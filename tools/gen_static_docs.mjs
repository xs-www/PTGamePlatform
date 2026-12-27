#!/usr/bin/env node
// @static-doc
// 作用：通用静态文档生成引擎：读取项目 static_docs.config.mjs，从源码 @static-doc 注释与 sidecar 提取文档元数据、自动提取符号，生成镜像文件页、模块索引、首页与 SHA-256 manifest，并支持 --check 与原子替换。
//
// ## 契约与约束
// - 只读源码、sidecar 与配置；只写 outputRoot，且先写入临时目录再原子替换。
// - 项目专属路径、模块、跳过项、首页文案全部来自配置；本文件不硬编码任何项目内容。
// - 元数据优先级：源码 @static-doc > docs/static_headers 镜像 sidecar；不读取旧的逐文件策展数据。
// - --check 只比较不落盘；提交前必须通过。
// @end-static-doc

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const GENERATOR_VERSION = "1.0.0";
export const RULE_VERSION = "3.0";
export const DEFAULT_CONFIG_NAME = "static_docs.config.mjs";

const ENGINE_PATH = fileURLToPath(import.meta.url);
const ENGINE_DIR = path.dirname(ENGINE_PATH);
const DEFAULT_PROJECT_ROOT = path.resolve(ENGINE_DIR, "..");
const MODES = new Set(["micro", "compact", "deep", "index-only"]);
const BUILD_TEMP_PREFIX = ".static-build-";
const BUILD_BACKUP_PREFIX = ".static-backup-";
const ALWAYS_SKIP_DIRS = new Set([".git", ".hg", ".svn"]);
const HEADER_README = "README.md";

const DEFAULT_SOURCE_EXTENSIONS = [
  ".gd", ".gdshader", ".godot", ".tscn", ".tres", ".cfg",
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".vue", ".svelte",
  ".py", ".pyi", ".ps1", ".psm1", ".sh", ".bash", ".bat", ".cmd",
  ".md", ".mdx", ".json", ".jsonc", ".yml", ".yaml", ".toml", ".ini",
  ".xml", ".html", ".htm", ".css", ".scss", ".sass", ".less",
  ".sql", ".proto", ".rs", ".go", ".java", ".kt", ".kts",
  ".c", ".h", ".cc", ".cpp", ".hpp", ".cs", ".php", ".rb", ".lua",
  ".swift", ".dart", ".ex", ".exs", ".erl", ".hs", ".r", ".jl",
  ".tf", ".gradle", ".properties",
];

const DEFAULT_SOURCE_BASENAMES = new Set([
  "Dockerfile", "Makefile", "CMakeLists.txt", "Procfile",
  ".dockerignore", ".gitignore", ".gitattributes", ".editorconfig", ".env.example",
]);

const DEFAULT_TYPE_LABELS = {
  ".gd": "GDScript 源文件",
  ".gdshader": "Godot 着色器",
  ".tscn": "Godot 场景",
  ".tres": "Godot 资源",
  ".js": "JavaScript 脚本",
  ".mjs": "Node ES 模块",
  ".cjs": "Node CommonJS 模块",
  ".ts": "TypeScript 源文件",
  ".tsx": "TypeScript React 组件",
  ".jsx": "JavaScript React 组件",
  ".py": "Python 源文件",
  ".ps1": "PowerShell 脚本",
  ".sh": "Shell 脚本",
  ".md": "Markdown 文档",
  ".json": "JSON 数据/配置",
  ".yml": "YAML 配置",
  ".yaml": "YAML 配置",
  ".toml": "TOML 配置",
  ".html": "HTML 页面",
  ".css": "样式表",
  ".sql": "SQL 脚本",
  ".rs": "Rust 源文件",
  ".go": "Go 源文件",
  ".java": "Java 源文件",
};

const CONFIG_KEYS = new Set([
  "project", "sourceRoots", "outputRoot", "headerRoot", "modules",
  "extraSources", "skipSources", "copyPages", "extractors",
  "headerScanLines", "mode", "groupedRoles", "typeLabels",
  "sourceExtensions", "ruleVersion",
]);
const PROJECT_KEYS = new Set(["title", "summary", "headerFile"]);

function fail(message) {
  throw new Error(message);
}

function toPosix(value) {
  return value.split("\\").join("/");
}

function trimBlankLines(lines) {
  const copy = [...lines];
  while (copy.length && !copy[0].trim()) copy.shift();
  while (copy.length && !copy[copy.length - 1].trim()) copy.pop();
  return copy;
}

function cell(value) {
  return String(value).replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function linkPath(value) {
  return value
    .replace(/%/g, "%25")
    .replace(/ /g, "%20")
    .replace(/#/g, "%23")
    .replace(/\?/g, "%3F")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29");
}

function relativeLink(fromOutputPath, toOutputPath) {
  const fromDir = path.posix.dirname(fromOutputPath);
  let relative = path.posix.relative(fromDir, toOutputPath);
  if (!relative.startsWith(".")) relative = "./" + relative;
  return linkPath(relative);
}

function normalizeRelative(value, field, { allowDot = true, allowGlob = true } = {}) {
  if (typeof value !== "string" || !value.trim()) fail(`${field} 必须是非空字符串`);
  let result = toPosix(value.trim()).replace(/^\.\//, "");
  while (result.startsWith("./")) result = result.slice(2);
  if (path.posix.isAbsolute(result) || /^[A-Za-z]:\//.test(result)) fail(`${field} 必须是相对路径：${value}`);
  const segments = result.split("/").filter((segment) => segment && segment !== ".");
  if (segments.some((segment) => segment === "..")) fail(`${field} 不能包含 ".."：${value}`);
  if (!allowGlob && segments.some((segment) => /[*?]/.test(segment))) fail(`${field} 不能包含通配符：${value}`);
  result = segments.join("/");
  if (!result) {
    if (allowDot) return ".";
    fail(`${field} 不能是项目根目录`);
  }
  return result;
}

function normalizeList(value, field, options = {}) {
  if (!Array.isArray(value)) fail(`${field} 必须是数组`);
  return value.map((entry, index) => normalizeRelative(entry, `${field}[${index}]`, options));
}

function isWithin(child, parent) {
  return parent === "." || child === parent || child.startsWith(parent + "/");
}

function isExcludedOutput(ctx, relative) {
  return isWithin(relative, ctx.outputRoot) || isWithin(relative, ctx.headerRoot);
}

function globToRegExp(pattern) {
  let source = "^";
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        index += 1;
        if (pattern[index + 1] === "/") index += 1;
        source += ".*";
      } else {
        source += "[^/]*";
      }
    } else if (char === "?") {
      source += "[^/]";
    } else if (".+^$()[]{}|\\".includes(char)) {
      source += "\\" + char;
    } else {
      source += char;
    }
  }
  return new RegExp(source + "$");
}

function matchesSkip(relative, baseName, pattern) {
  if (pattern === ".") return false;
  if (pattern.includes("*") || pattern.includes("?")) {
    const regex = globToRegExp(pattern);
    return regex.test(relative) || (!pattern.includes("/") && regex.test(baseName));
  }
  if (baseName === pattern) return true;
  return relative === pattern || relative.startsWith(pattern + "/");
}

function isSourceFile(ctx, name) {
  if (DEFAULT_SOURCE_BASENAMES.has(name)) return true;
  if (ctx.sourceBasenames.has(name)) return true;
  const extension = path.extname(name).toLowerCase();
  return ctx.sourceExtensions.has(extension);
}

// ---------------------------------------------------------------------------
// Symbol extractors
// ---------------------------------------------------------------------------

function readArguments(lines, lineIndex, openIndex) {
  let depth = 0;
  let params = "";
  let quote = null;
  let escaped = false;
  for (let index = lineIndex; index < lines.length; index += 1) {
    const line = lines[index];
    const start = index === lineIndex ? openIndex : 0;
    for (let column = start; column < line.length; column += 1) {
      const char = line[column];
      if (quote) {
        params += char;
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === '"' || char === "'" || char === "`") {
        quote = char;
        params += char;
        continue;
      }
      if (char === "(") {
        depth += 1;
        if (depth === 1) continue;
      } else if (char === ")") {
        depth -= 1;
        if (depth === 0) {
          const normalizedParams = params.replace(/\s+/g, " ").trim().replace(/,\s*$/, "");
          return { params: normalizedParams, endLine: index, tail: line.slice(column + 1) };
        }
      }
      params += char;
    }
    params += " ";
  }
  return null;
}

function functionLabel(name, args, returnType = "") {
  const base = returnType ? `${name}(${args}) -> ${returnType}` : `${name}(${args})`;
  return base;
}

function extractJavaScriptSymbols(source, text) {
  const symbols = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || /^\s*\/\//.test(line) || /^\s*\*/.test(line)) continue;

    let match = /^[ \t]*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/.exec(line);
    if (match) {
      const args = readArguments(lines, index, line.indexOf("(", match.index));
      if (args) {
        symbols.push({ label: functionLabel(match[1], args.params), line: index + 1, kind: "function" });
        continue;
      }
    }

    match = /^[ \t]*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (match) {
      symbols.push({ label: match[1], line: index + 1, kind: "class" });
      continue;
    }

    match = /^[ \t]*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/.exec(line);
    if (match) {
      const args = readArguments(lines, index, line.indexOf("(", match.index));
      if (args && /^\s*=>/.test(args.tail)) {
        symbols.push({ label: functionLabel(match[1], args.params), line: index + 1, kind: "function" });
        continue;
      }
    }

    match = /^[ \t]*(?:export\s+)?(?:const|let|var)\s+([A-Z][A-Z0-9_]+)\s*=/.exec(line);
    if (match) {
      symbols.push({ label: match[1], line: index + 1, kind: "const" });
    }
  }
  return symbols;
}

function extractPythonSymbols(source, text) {
  const symbols = [];
  const lines = text.split(/\r?\n/);
  let currentClass = null;
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    const stripped = raw.trim();
    if (!stripped || stripped.startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    const classMatch = /^class\s+([A-Za-z_]\w*)/.exec(stripped);
    if (indent === 0 && classMatch) {
      currentClass = classMatch[1];
      symbols.push({ label: currentClass, line: index + 1, kind: "class" });
      continue;
    }
    if (indent === 0 && !stripped.startsWith("@") && !/^(?:async\s+)?def\s/.test(stripped)) {
      currentClass = null;
    }
    const defMatch = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(stripped);
    if (defMatch) {
      const name = defMatch[1];
      if (name.startsWith("_") && !name.startsWith("__")) continue;
      const args = readArguments(lines, index, raw.indexOf("("));
      if (!args) continue;
      const qualified = currentClass && indent > 0 ? `${currentClass}.${name}` : name;
      symbols.push({ label: functionLabel(qualified, args.params), line: index + 1, kind: "function" });
      continue;
    }
    if (indent === 0) {
      const constMatch = /^([A-Z][A-Z0-9_]+)\s*(?::[^=\n]+)?=/.exec(stripped);
      if (constMatch) symbols.push({ label: constMatch[1], line: index + 1, kind: "const" });
    }
  }
  return symbols;
}

function extractGdscriptSymbols(source, text) {
  const symbols = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const classMatch = /^class_name\s+([A-Za-z_]\w*)/.exec(line);
    if (classMatch) {
      symbols.push({ label: classMatch[1], line: index + 1, kind: "class" });
      continue;
    }
    const signalMatch = /^signal\s+([A-Za-z_]\w*)/.exec(line);
    if (signalMatch) {
      symbols.push({ label: `${signalMatch[1]} (signal)`, line: index + 1, kind: "signal" });
      continue;
    }
    const constMatch = /^const\s+([A-Z][A-Z0-9_]*)\s*(?::[^=\n]+)?=/.exec(line);
    if (constMatch) {
      symbols.push({ label: constMatch[1], line: index + 1, kind: "const" });
      continue;
    }
    const funcMatch = /^(?:static\s+)?func\s+([A-Za-z_]\w*)\s*\(/.exec(line);
    if (funcMatch) {
      const name = funcMatch[1];
      if (name.startsWith("_") && name !== "_init") continue;
      const args = readArguments(lines, index, line.indexOf("(", funcMatch.index));
      if (!args) continue;
      const returnMatch = /->\s*([^:]+?)\s*:/.exec(args.tail);
      const returnType = returnMatch ? returnMatch[1].trim() : "";
      symbols.push({ label: functionLabel(name, args.params, returnType), line: index + 1, kind: "function" });
    }
  }
  return symbols;
}

const EXTRACTORS = {
  javascript: {
    extensions: [".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".vue", ".svelte"],
    extract: extractJavaScriptSymbols,
  },
  python: {
    extensions: [".py", ".pyi"],
    extract: extractPythonSymbols,
  },
  gdscript: {
    extensions: [".gd"],
    extract: extractGdscriptSymbols,
  },
};

export const EXTRACTOR_NAMES = Object.keys(EXTRACTORS);

export function extractSymbols(source, text, extractors = EXTRACTOR_NAMES) {
  const extension = path.posix.extname(source).toLowerCase();
  for (const name of extractors) {
    const extractor = EXTRACTORS[name];
    if (extractor && extractor.extensions.includes(extension)) {
      const symbols = extractor.extract(source, text);
      const seen = new Set();
      return symbols
        .filter((symbol) => {
          const key = `${symbol.label}@${symbol.line}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .sort((left, right) => left.line - right.line);
    }
  }
  return [];
}

// ---------------------------------------------------------------------------
// Annotation and sidecar parsing
// ---------------------------------------------------------------------------

export function stripDocComment(line) {
  let value = line.trimStart();
  if (value.startsWith("-->")) return "";
  if (value.startsWith("*/")) return "";
  if (value.startsWith("//")) return value.replace(/^\/{2,3}\s?/, "").trimEnd();
  if (value.startsWith("#")) return value.replace(/^#{1,3}\s?/, "").trimEnd();
  if (value.startsWith(";")) return value.replace(/^;\s?/, "").trimEnd();
  if (value.startsWith("--")) return value.replace(/^--\s?/, "").trimEnd();
  if (value.startsWith("<!--")) return value.replace(/^<!--\s?/, "").replace(/\s*-->$/, "").trimEnd();
  if (value.startsWith("/*")) return value.replace(/^\/\*+\s?/, "").replace(/\s*\*\/$/, "").trimEnd();
  if (value.startsWith("*")) return value.replace(/^\*\s?/, "").replace(/\s*\*\/$/, "").trimEnd();
  return value.trimEnd();
}

function commentStyleFor(line) {
  const value = line.trimStart();
  if (value.startsWith("<!--")) return { type: "html" };
  if (value.startsWith("/*")) return { type: "block" };
  if (value.startsWith("//")) return { type: "line", prefix: value.startsWith("///") ? "///" : "//" };
  if (value.startsWith("#")) {
    const hashes = /^#+/.exec(value)[0];
    return { type: "line", prefix: hashes.slice(0, 3) };
  }
  if (value.startsWith(";")) return { type: "line", prefix: ";" };
  if (value.startsWith("--")) return { type: "line", prefix: "--" };
  if (value.startsWith("*")) return { type: "block" };
  return { type: "html" };
}

// Strip exactly the prefix used by the opening marker. HTML/Markdown blocks carry
// raw Markdown, so their heading/bullet syntax must survive untouched.
function stripAnnotatedLine(line, style) {
  if (style.type === "html") {
    let value = line.trimStart();
    if (value.startsWith("<!--")) {
      value = value.slice(4);
      if (value.startsWith(" ")) value = value.slice(1);
    }
    if (value.trim() === "-->") return "";
    value = value.replace(/\s*-->\s*$/, "").trimEnd();
    return value;
  }
  if (style.type === "block") {
    let value = line.trimStart();
    if (value.startsWith("/*")) {
      value = value.slice(2);
      if (value.startsWith(" ")) value = value.slice(1);
    }
    if (value.startsWith("*/")) return "";
    if (value.startsWith("*")) value = value.slice(1);
    if (value.startsWith(" ")) value = value.slice(1);
    return value.replace(/\s*\*\/\s*$/, "").trimEnd();
  }
  let value = line.trimStart();
  if (value.startsWith(style.prefix)) {
    value = value.slice(style.prefix.length);
    if (value.startsWith(" ")) value = value.slice(1);
  }
  return value.trimEnd();
}

export function parseDocFragment(lines, source) {
  const content = trimBlankLines(lines);
  const roleIndex = content.findIndex((line) => /^(?:作用|role)\s*[：:]/i.test(line.trim()));
  if (roleIndex < 0) fail(`${source}: 文档块必须包含 "作用：..." 或 "role: ..."`);
  const role = content[roleIndex].trim().replace(/^(?:作用|role)\s*[：:]\s*/i, "").trim();
  if (!role) fail(`${source}: "作用" 不能为空`);
  content.splice(roleIndex, 1);
  return { role, fragment: trimBlankLines(content).join("\n") };
}

export function extractAnnotatedDoc(source, text, { scanLines = 120 } = {}) {
  const lines = text.split(/\r?\n/);
  let start = -1;
  for (let index = 0; index < Math.min(lines.length, scanLines); index += 1) {
    if (stripDocComment(lines[index]) === "@static-doc") {
      start = index;
      break;
    }
  }
  if (start < 0) return null;
  const style = commentStyleFor(lines[start]);
  const content = [];
  let closed = false;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = stripAnnotatedLine(lines[index], style);
    if (line.trim() === "@end-static-doc") {
      closed = true;
      break;
    }
    content.push(line);
  }
  if (!closed) fail(`${source}: @static-doc 缺少 @end-static-doc`);
  return parseDocFragment(content, source);
}

export function parseSidecarDoc(source, content) {
  const lines = content.split(/\r?\n/);
  if (lines.some((line) => stripDocComment(line) === "@static-doc")) {
    fail(`${source}: sidecar 不要写 @static-doc 标记，直接以 "作用：..." 开头`);
  }
  return parseDocFragment(lines, source);
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export async function loadConfig(configPath) {
  const absolute = path.resolve(configPath);
  if (!fs.existsSync(absolute)) fail(`找不到配置文件：${absolute}`);
  const url = pathToFileURL(absolute).href + `?v=${Date.now()}`;
  let module;
  try {
    module = await import(url);
  } catch (error) {
    fail(`无法加载配置文件 ${absolute}: ${error.message}`);
  }
  const raw = module.default ?? module.config;
  if (!raw || typeof raw !== "object") fail(`配置文件必须默认导出一个对象：${absolute}`);
  return raw;
}

export function normalizeConfig(raw, { root = DEFAULT_PROJECT_ROOT, configPath = null } = {}) {
  if (!raw || typeof raw !== "object") fail("配置必须是一个对象");
  for (const key of Object.keys(raw)) {
    if (!CONFIG_KEYS.has(key)) fail(`未知配置字段：${key}`);
  }

  const projectRaw = raw.project ?? {};
  if (typeof projectRaw !== "object") fail("project 必须是对象");
  for (const key of Object.keys(projectRaw)) {
    if (!PROJECT_KEYS.has(key)) fail(`未知 project 字段：${key}`);
  }

  const sourceRoots = normalizeList(raw.sourceRoots ?? ["."], "sourceRoots", { allowDot: true, allowGlob: false });
  if (!sourceRoots.length) fail("sourceRoots 不能为空");

  const outputRoot = normalizeRelative(raw.outputRoot ?? "docs/static", "outputRoot", { allowDot: false, allowGlob: false });
  const headerRoot = normalizeRelative(raw.headerRoot ?? "docs/static_headers", "headerRoot", { allowDot: false, allowGlob: false });
  if (outputRoot === headerRoot) fail("outputRoot 与 headerRoot 不能相同");
  if (isWithin(outputRoot, headerRoot) || isWithin(headerRoot, outputRoot)) {
    fail("outputRoot 与 headerRoot 不能互相包含");
  }
  for (const [index, sourceRoot] of sourceRoots.entries()) {
    if (isWithin(sourceRoot, outputRoot) || isWithin(sourceRoot, headerRoot)) {
      fail(`sourceRoots[${index}] 不能位于输出目录内：${sourceRoot}`);
    }
  }

  const modules = [];
  const modulePaths = new Set();
  for (const [index, entry] of (raw.modules ?? []).entries()) {
    const value = typeof entry === "string" ? { path: entry } : entry;
    if (!value || typeof value !== "object") fail(`modules[${index}] 必须是字符串或对象`);
    const modulePath = normalizeRelative(value.path, `modules[${index}].path`, { allowDot: false, allowGlob: false });
    if (modulePaths.has(modulePath)) fail(`modules 存在重复路径：${modulePath}`);
    if (isWithin(modulePath, outputRoot) || isWithin(modulePath, headerRoot)) {
      fail(`modules[${index}].path 不能位于输出目录内：${modulePath}`);
    }
    if (!sourceRoots.some((sourceRoot) => isWithin(modulePath, sourceRoot))) {
      fail(`modules[${index}].path 必须位于某个 sourceRoot 内：${modulePath}`);
    }
    if (value.intro !== undefined && typeof value.intro !== "string") fail(`modules[${index}].intro 必须是字符串`);
    if (value.contracts !== undefined && !Array.isArray(value.contracts)) fail(`modules[${index}].contracts 必须是数组`);
    const contracts = (value.contracts ?? []).map((contract, contractIndex) => {
      if (typeof contract !== "string") fail(`modules[${index}].contracts[${contractIndex}] 必须是字符串`);
      return contract.trim();
    }).filter(Boolean);
    modulePaths.add(modulePath);
    modules.push({ path: modulePath, intro: (value.intro ?? "").trim(), contracts });
  }

  const extraSources = normalizeList(raw.extraSources ?? [], "extraSources", { allowDot: false, allowGlob: false });
  for (const extra of extraSources) {
    if (isExcludedOutput({ outputRoot, headerRoot }, extra)) fail(`extraSources 不能位于输出目录内：${extra}`);
  }

  const skipSources = normalizeList(raw.skipSources ?? [], "skipSources", { allowDot: true, allowGlob: true });

  const copyPages = (raw.copyPages ?? []).map((entry, index) => {
    const value = Array.isArray(entry) ? { source: entry[0], target: entry[1] } : entry;
    if (!value || typeof value !== "object") fail(`copyPages[${index}] 必须是 [source, target] 或对象`);
    const source = normalizeRelative(value.source, `copyPages[${index}].source`, { allowDot: false, allowGlob: false });
    const target = normalizeRelative(value.target, `copyPages[${index}].target`, { allowDot: false, allowGlob: false });
    return { source, target };
  });

  const extractors = raw.extractors ?? EXTRACTOR_NAMES;
  if (!Array.isArray(extractors) || !extractors.length) fail("extractors 必须是非空数组");
  for (const extractor of extractors) {
    if (!EXTRACTOR_NAMES.includes(extractor)) {
      fail(`未知提取器：${extractor}（可用：${EXTRACTOR_NAMES.join(", ")}）`);
    }
  }

  const headerScanLines = raw.headerScanLines ?? 120;
  if (!Number.isInteger(headerScanLines) || headerScanLines < 1) fail("headerScanLines 必须是正整数");

  const mode = raw.mode ?? "compact";
  if (!MODES.has(mode)) fail(`未知 mode：${mode}（可用：${[...MODES].join(", ")}）`);

  if (raw.groupedRoles !== undefined && (typeof raw.groupedRoles !== "object" || Array.isArray(raw.groupedRoles))) {
    fail("groupedRoles 必须是对象");
  }
  const groupedRoles = {};
  for (const [key, value] of Object.entries(raw.groupedRoles ?? {})) {
    if (typeof value !== "string" || !value.trim()) fail(`groupedRoles["${key}"] 必须是非空字符串`);
    const normalizedKey = toPosix(key.trim()).replace(/^\.\//, "").replace(/\/+$/, "");
    if (!normalizedKey) fail(`groupedRoles 的键不能为空：${key}`);
    groupedRoles[normalizedKey] = value.trim();
  }

  if (raw.typeLabels !== undefined && (typeof raw.typeLabels !== "object" || Array.isArray(raw.typeLabels))) {
    fail("typeLabels 必须是对象");
  }
  const typeLabels = {};
  for (const [key, value] of Object.entries(raw.typeLabels ?? {})) {
    if (typeof value !== "string" || !value.trim()) fail(`typeLabels["${key}"] 必须是非空字符串`);
    const normalizedKey = key.trim().toLowerCase();
    typeLabels[normalizedKey.startsWith(".") ? normalizedKey : "." + normalizedKey] = value.trim();
  }

  const sourceExtensions = raw.sourceExtensions
    ? raw.sourceExtensions.map((extension, index) => {
      if (typeof extension !== "string" || !extension.trim()) fail(`sourceExtensions[${index}] 必须是字符串`);
      const normalized = extension.trim().toLowerCase();
      return normalized.startsWith(".") ? normalized : "." + normalized;
    })
    : DEFAULT_SOURCE_EXTENSIONS;
  if (!sourceExtensions.length) fail("sourceExtensions 不能为空数组");

  const ruleVersion = raw.ruleVersion ?? RULE_VERSION;
  if (typeof ruleVersion !== "string" || !ruleVersion.trim()) fail("ruleVersion 必须是非空字符串");

  const headerFile = projectRaw.headerFile == null
    ? null
    : normalizeRelative(projectRaw.headerFile, "project.headerFile", { allowDot: false, allowGlob: false });
  if (headerFile && isWithin(headerFile, outputRoot)) fail("project.headerFile 不能位于 outputRoot 内");
  if (projectRaw.title !== undefined && typeof projectRaw.title !== "string") fail("project.title 必须是字符串");
  if (projectRaw.summary !== undefined && typeof projectRaw.summary !== "string") fail("project.summary 必须是字符串");

  const absoluteRoot = path.resolve(root);
  const defaultTitle = `${path.basename(absoluteRoot)} — 静态代码文档`;
  const defaultSummary = "面向阅读者与 AI 的代码索引：先看模块，再看文件，最后按需查看重点函数。";
  const configRelative = configPath && fs.existsSync(configPath)
    ? toPosix(path.relative(absoluteRoot, path.resolve(configPath)))
    : null;
  const configOutsideRoot = configRelative && (configRelative.startsWith("..") || path.posix.isAbsolute(configRelative));

  return {
    root: absoluteRoot,
    configPath: configPath ? path.resolve(configPath) : null,
    configRelative: configOutsideRoot ? null : configRelative,
    project: {
      title: (projectRaw.title ?? defaultTitle).trim() || defaultTitle,
      summary: (projectRaw.summary ?? defaultSummary).trim() || defaultSummary,
      headerFile,
    },
    sourceRoots,
    outputRoot,
    headerRoot,
    headerRootAbs: path.join(absoluteRoot, headerRoot),
    modules,
    extraSources,
    skipSources,
    copyPages,
    extractors,
    headerScanLines,
    mode,
    groupedRoles,
    typeLabels,
    sourceExtensions: new Set(sourceExtensions),
    sourceBasenames: new Set(DEFAULT_SOURCE_BASENAMES),
    ruleVersion,
  };
}

export async function createContext({ root = DEFAULT_PROJECT_ROOT, configPath = null } = {}) {
  const absoluteRoot = path.resolve(root);
  const absoluteConfig = configPath
    ? path.resolve(configPath)
    : path.join(absoluteRoot, "tools", DEFAULT_CONFIG_NAME);
  const config = await loadConfig(absoluteConfig);
  return normalizeConfig(config, { root: absoluteRoot, configPath: absoluteConfig });
}

// ---------------------------------------------------------------------------
// Source collection
// ---------------------------------------------------------------------------

function readText(absolutePath) {
  return fs.readFileSync(absolutePath, "utf8");
}

function walkSourceRoot(ctx, rootRelative, collected) {
  const absoluteRoot = path.join(ctx.root, rootRelative);
  if (!fs.existsSync(absoluteRoot) || !fs.statSync(absoluteRoot).isDirectory()) {
    fail(`sourceRoot 不存在或不是目录：${rootRelative}`);
  }
  const pending = [{ absolute: absoluteRoot, relative: rootRelative === "." ? "" : rootRelative }];
  while (pending.length) {
    const current = pending.pop();
    const entries = fs.readdirSync(current.absolute, { withFileTypes: true })
      .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      const relative = current.relative ? `${current.relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (ALWAYS_SKIP_DIRS.has(entry.name)) continue;
        if (entry.name.startsWith(BUILD_TEMP_PREFIX) || entry.name.startsWith(BUILD_BACKUP_PREFIX)) continue;
        if (isExcludedOutput(ctx, relative)) continue;
        if (ctx.skipSources.some((pattern) => matchesSkip(relative, entry.name, pattern))) continue;
        pending.push({ absolute: path.join(current.absolute, entry.name), relative });
        continue;
      }
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      if (isExcludedOutput(ctx, relative)) continue;
      if (ctx.skipSources.some((pattern) => matchesSkip(relative, entry.name, pattern))) continue;
      if (!isSourceFile(ctx, entry.name)) continue;
      if (entry.isSymbolicLink()) {
        let real = "";
        try {
          real = fs.realpathSync(path.join(current.absolute, entry.name));
        } catch {
          continue;
        }
        const relativeReal = toPosix(path.relative(ctx.root, real));
        if (relativeReal.startsWith("..") || path.posix.isAbsolute(relativeReal)) continue;
      }
      collected.add(relative);
    }
  }
}

export function collectSources(ctx) {
  const collected = new Set();
  for (const sourceRoot of ctx.sourceRoots) walkSourceRoot(ctx, sourceRoot, collected);
  for (const extra of ctx.extraSources) {
    const absolute = path.join(ctx.root, extra);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
      fail(`extraSource 不存在或不是文件：${extra}`);
    }
    collected.add(extra);
  }
  return [...collected].sort();
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

function sidecarPath(ctx, source) {
  return path.join(ctx.headerRootAbs, `${source}.md`);
}

function metadataFor(ctx, source, cache) {
  if (cache.has(source)) return cache.get(source);
  let metadata = null;
  const absolute = path.join(ctx.root, source);
  if (fs.existsSync(absolute) && fs.statSync(absolute).isFile()) {
    metadata = extractAnnotatedDoc(source, readText(absolute), { scanLines: ctx.headerScanLines });
  }
  if (!metadata) {
    const sidecar = sidecarPath(ctx, source);
    if (fs.existsSync(sidecar)) metadata = parseSidecarDoc(source, readText(sidecar));
  }
  cache.set(source, metadata);
  return metadata;
}

function walkAllFiles(absoluteRoot, collected = []) {
  if (!fs.existsSync(absoluteRoot)) return collected;
  for (const entry of fs.readdirSync(absoluteRoot, { withFileTypes: true })) {
    if (entry.name.startsWith(BUILD_TEMP_PREFIX) || entry.name.startsWith(BUILD_BACKUP_PREFIX)) continue;
    const absolute = path.join(absoluteRoot, entry.name);
    if (entry.isDirectory()) {
      walkAllFiles(absolute, collected);
    } else if (entry.isFile()) {
      collected.push(absolute);
    }
  }
  return collected;
}

function validateSidecars(ctx, sources) {
  if (!fs.existsSync(ctx.headerRootAbs)) return;
  if (!fs.statSync(ctx.headerRootAbs).isDirectory()) fail(`headerRoot 不是目录：${ctx.headerRoot}`);
  const sourceSet = new Set(sources);
  const headerAbsolute = ctx.project.headerFile ? path.join(ctx.root, ctx.project.headerFile) : null;
  for (const absolute of walkAllFiles(ctx.headerRootAbs)) {
    const relative = path.relative(ctx.headerRootAbs, absolute);
    const relativePosix = toPosix(relative);
    const baseName = path.basename(relativePosix);
    if (relativePosix === HEADER_README) continue;
    if (relativePosix === "INDEX.md") continue;
    if (headerAbsolute && path.resolve(absolute) === path.resolve(headerAbsolute)) continue;
    if (baseName.startsWith(".")) continue;
    if (baseName === "Thumbs.db" || baseName === "desktop.ini") continue;
    if (/\.(?:bak|tmp|swp)$/i.test(baseName) || baseName.endsWith("~")) continue;
    if (!relativePosix.endsWith(".md")) fail(`sidecar 必须使用 Markdown：${relativePosix}`);
    const source = relativePosix.slice(0, -3);
    if (!sourceSet.has(source)) {
      fail(`孤立的 sidecar：${ctx.headerRoot}/${relativePosix}（找不到源码 ${source}）`);
    }
  }
}

function readHeaderContent(ctx) {
  if (!ctx.project.headerFile) return null;
  const absolute = path.join(ctx.root, ctx.project.headerFile);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
    fail(`project.headerFile 不存在：${ctx.project.headerFile}`);
  }
  return readText(absolute).trimEnd();
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

export function sourceTypeLabel(ctx, source) {
  const extension = path.posix.extname(source).toLowerCase();
  if (ctx.typeLabels[extension]) return ctx.typeLabels[extension];
  if (DEFAULT_TYPE_LABELS[extension]) return DEFAULT_TYPE_LABELS[extension];
  if (extension) return `${extension.slice(1).toUpperCase()} 文件`;
  return "文本文件";
}

function moduleFor(ctx, source) {
  for (const module of ctx.modules) {
    if (source === module.path || source.startsWith(module.path + "/")) return module;
  }
  return null;
}

function fallbackRole(source) {
  const baseName = path.posix.basename(source);
  if (baseName === "README.md") return "目录说明";
  if (baseName.endsWith(".json")) return `JSON 数据：${baseName}`;
  if (baseName.endsWith(".yml") || baseName.endsWith(".yaml")) return `配置：${baseName}`;
  if (baseName.endsWith(".md")) return `文档：${baseName}`;
  return `源文件：${baseName}`;
}

function roleFor(ctx, source, metadata) {
  if (metadata) return metadata.role;
  let bestKey = null;
  let bestRole = null;
  for (const [key, role] of Object.entries(ctx.groupedRoles)) {
    if (source === key || source.startsWith(key + "/")) {
      if (!bestKey || key.length > bestKey.length) {
        bestKey = key;
        bestRole = role;
      }
    }
  }
  return bestRole ?? fallbackRole(source);
}

function ensureDir(absolutePath) {
  fs.mkdirSync(absolutePath, { recursive: true });
}

function writeOutputFile(docRoot, relativePath, content) {
  const absolute = path.join(docRoot, relativePath.split("/").join(path.sep));
  ensureDir(path.dirname(absolute));
  fs.writeFileSync(absolute, content, "utf8");
}

function renderSymbolTable(symbols) {
  const lines = ["## 关键符号", "", "| 符号 | 位置 |", "| --- | --- |"];
  for (const symbol of symbols) {
    const label = symbol.label.replace(/`/g, "'").replace(/\|/g, "\\|");
    lines.push(`| \`${label}\` | L${symbol.line} |`);
  }
  lines.push("");
  return lines;
}

function renderFilePage(ctx, docRoot, source, metadata) {
  const text = readText(path.join(ctx.root, source));
  const symbols = extractSymbols(source, text, ctx.extractors);
  const lines = [`# \`${source}\``, "", `> 作用：${metadata.role}`, ""];
  lines.push(`- 类型：${sourceTypeLabel(ctx, source)}`);
  lines.push("");
  if (symbols.length) lines.push(...renderSymbolTable(symbols));
  if (metadata.fragment) {
    lines.push(metadata.fragment);
    lines.push("");
  }
  const module = moduleFor(ctx, source);
  if (module) {
    lines.push(`模块索引：[${module.path}](${relativeLink(`${source}.md`, `${module.path}/README.md`)})`);
    lines.push("");
  }
  writeOutputFile(docRoot, `${source}.md`, lines.join("\n"));
}

function renderModuleReadme(ctx, docRoot, module, sources, cache) {
  const moduleSources = sources.filter((source) => moduleFor(ctx, source) === module);
  const lines = [`# \`${module.path}\``, ""];
  if (module.intro) {
    lines.push(`> ${module.intro}`, "");
  }
  if (moduleSources.length) {
    lines.push("## 文件索引", "", "| 文件 | 职责 | 文档 |", "| --- | --- | --- |");
    for (const source of moduleSources) {
      const metadata = cache.get(source) ?? null;
      const relativeSource = path.posix.relative(module.path, source);
      const docCell = metadata
        ? `[查看](${relativeLink(`${module.path}/README.md`, `${source}.md`)})`
        : "本页";
      lines.push(`| \`${cell(relativeSource)}\` | ${cell(roleFor(ctx, source, metadata))} | ${docCell} |`);
    }
    lines.push("");
  }
  if (module.contracts.length) {
    lines.push("## 模块契约", "");
    for (const contract of module.contracts) lines.push(`- ${contract}`);
    lines.push("");
  }
  writeOutputFile(docRoot, `${module.path}/README.md`, lines.join("\n"));
}

function renderRootReadme(ctx, docRoot, { generatedAt, commit, sources, cache, copiedPages }) {
  const lines = [];
  const header = readHeaderContent(ctx);
  if (header) {
    lines.push(header, "");
  } else {
    lines.push(`# ${ctx.project.title}`, "", `> ${ctx.project.summary}`, "");
  }

  if (ctx.modules.length) {
    lines.push("## 模块索引", "", "| 模块 | 内容 |", "| --- | --- |");
    for (const module of ctx.modules) {
      const intro = module.intro || "见模块 README。";
      lines.push(`| [\`${module.path}\`](${linkPath(module.path + "/README.md")}) | ${cell(intro)} |`);
    }
    lines.push("");
  }

  const rootSources = sources.filter((source) => !moduleFor(ctx, source));
  if (rootSources.length) {
    lines.push("## 其他文件", "", "| 文件 | 职责 | 文档 |", "| --- | --- | --- |");
    for (const source of rootSources) {
      const metadata = cache.get(source) ?? null;
      const docCell = metadata ? `[查看](${relativeLink("README.md", `${source}.md`)})` : "本页";
      lines.push(`| \`${cell(source)}\` | ${cell(roleFor(ctx, source, metadata))} | ${docCell} |`);
    }
    lines.push("");
  }

  const engineRelative = toPosix(path.relative(ctx.root, ENGINE_PATH));
  const engineInsideRoot = engineRelative && !engineRelative.startsWith("..") && !path.posix.isAbsolute(engineRelative);
  const command = engineInsideRoot ? `node ${engineRelative}` : "node <skill>/scripts/gen_static_docs.mjs";
  lines.push("## 生成信息", "");
  lines.push(`- 生成时间：${generatedAt}`);
  lines.push(`- 生成 commit：\`${commit}\``);
  lines.push(`- 模式：\`${ctx.mode}\`；规则版本：\`${ctx.ruleVersion}\`；生成器：\`${GENERATOR_VERSION}\``);
  if (ctx.configRelative) lines.push(`- 项目配置：\`${ctx.configRelative}\``);
  lines.push(`- 更新方式：在源码前 ${ctx.headerScanLines} 行维护 \`@static-doc\` 注释，或添加 \`${ctx.headerRoot}/<源码路径>.md\` sidecar，然后运行 \`${command}\`。`);
  lines.push(`- 检查方式：\`${command} --check\`；提交前必须通过。`);
  if (copiedPages.length) {
    lines.push(`- 复制页面：${copiedPages.map((page) => `[\`${page.target}\`](${linkPath(page.target)})`).join("、")}。`);
  }
  lines.push("- 变更依据：[`manifest.json`](manifest.json) 记录每个源文件的 SHA-256、文档位置与模块。");
  lines.push("");
  writeOutputFile(docRoot, "README.md", lines.join("\n"));
}

// ---------------------------------------------------------------------------
// Manifest, digests, atomic replacement
// ---------------------------------------------------------------------------

function sha256File(absolutePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(absolutePath)).digest("hex");
}

function currentCommit(root) {
  try {
    return execSync("git rev-parse --short HEAD", {
      cwd: root,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).toString().trim() || "uncommitted";
  } catch {
    return "uncommitted";
  }
}

function inputDigests(ctx, sources) {
  const digests = new Map();
  for (const source of sources) {
    const absolute = path.join(ctx.root, source);
    if (fs.existsSync(absolute)) digests.set(absolute, sha256File(absolute));
  }
  if (fs.existsSync(ctx.headerRootAbs)) {
    for (const absolute of walkAllFiles(ctx.headerRootAbs)) digests.set(absolute, sha256File(absolute));
  }
  if (ctx.configPath && fs.existsSync(ctx.configPath)) {
    digests.set(path.resolve(ctx.configPath), sha256File(ctx.configPath));
  }
  if (ctx.project.headerFile) {
    const headerAbsolute = path.join(ctx.root, ctx.project.headerFile);
    if (fs.existsSync(headerAbsolute)) digests.set(path.resolve(headerAbsolute), sha256File(headerAbsolute));
  }
  for (const page of ctx.copyPages) {
    const sourceAbsolute = path.join(ctx.root, page.source);
    if (fs.existsSync(sourceAbsolute)) digests.set(path.resolve(sourceAbsolute), sha256File(sourceAbsolute));
  }
  return digests;
}

function assertInputsUnchanged(before) {
  for (const [absolute, digest] of before) {
    if (!fs.existsSync(absolute)) fail(`生成期间文档输入被删除：${absolute}`);
    const current = sha256File(absolute);
    if (current !== digest) fail(`生成期间文档输入发生变化（可能有并行写入）：${absolute}`);
  }
}

function treeDigests(root) {
  const digests = new Map();
  for (const absolute of walkAllFiles(root)) {
    digests.set(toPosix(path.relative(root, absolute)), sha256File(absolute));
  }
  return digests;
}

function compareTrees(expectedRoot, candidateRoot) {
  const expected = treeDigests(expectedRoot);
  const candidate = treeDigests(candidateRoot);
  const paths = new Set([...expected.keys(), ...candidate.keys()]);
  return [...paths].sort().filter((relative) => expected.get(relative) !== candidate.get(relative));
}

function replaceDocsAtomically(tempRoot, docRoot) {
  const parent = path.dirname(docRoot);
  const backupRoot = path.join(parent, `${BUILD_BACKUP_PREFIX}${process.pid}-${Date.now()}`);
  const existed = fs.existsSync(docRoot);
  if (existed) fs.renameSync(docRoot, backupRoot);
  try {
    fs.renameSync(tempRoot, docRoot);
  } catch (error) {
    if (existed && fs.existsSync(backupRoot) && !fs.existsSync(docRoot)) {
      fs.renameSync(backupRoot, docRoot);
    }
    throw error;
  }
  if (existed) {
    try {
      fs.rmSync(backupRoot, { recursive: true, force: true });
    } catch {
      // A leftover backup is ignored by the walker; failing the build here would be worse.
    }
  }
}

function baselineGenerationInfo(docRoot) {
  const manifestPath = path.join(docRoot, "manifest.json");
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    return {
      generatedAt: typeof manifest.generated_at === "string" ? manifest.generated_at : undefined,
      commit: typeof manifest.commit === "string" ? manifest.commit : "uncommitted",
    };
  } catch {
    return { generatedAt: new Date(0).toISOString(), commit: "uncommitted" };
  }
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

export function buildDocs(ctx, docRoot, options = {}) {
  const sources = collectSources(ctx);
  for (const module of ctx.modules) {
    const hasSources = sources.some((source) => moduleFor(ctx, source) === module);
    const moduleAbsolute = path.join(ctx.root, module.path);
    if (!hasSources && (!fs.existsSync(moduleAbsolute) || !fs.statSync(moduleAbsolute).isDirectory())) {
      fail(`模块目录不存在：${module.path}（检查 modules[].path 与 sourceRoots）`);
    }
  }
  validateSidecars(ctx, sources);
  readHeaderContent(ctx);
  const inputsBefore = inputDigests(ctx, sources);
  ensureDir(docRoot);

  const cache = new Map();
  const documented = [];
  for (const source of sources) {
    const metadata = metadataFor(ctx, source, cache);
    if (metadata) {
      renderFilePage(ctx, docRoot, source, metadata);
      documented.push(source);
    }
  }
  for (const module of ctx.modules) renderModuleReadme(ctx, docRoot, module, sources, cache);

  const copiedPages = [];
  for (const [index, page] of ctx.copyPages.entries()) {
    if (page.target === "README.md" || page.target === "manifest.json") {
      fail(`copyPages[${index}].target 不能覆盖 ${page.target}`);
    }
    const sourceAbsolute = path.join(ctx.root, page.source);
    if (!fs.existsSync(sourceAbsolute) || !fs.statSync(sourceAbsolute).isFile()) {
      fail(`copyPages[${index}].source 不存在或不是文件：${page.source}`);
    }
    const targetAbsolute = path.join(docRoot, page.target.split("/").join(path.sep));
    if (fs.existsSync(targetAbsolute)) {
      fail(`copyPages[${index}].target 与已生成页面冲突：${page.target}`);
    }
    ensureDir(path.dirname(targetAbsolute));
    fs.copyFileSync(sourceAbsolute, targetAbsolute);
    copiedPages.push({ source: page.source, target: page.target });
  }

  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const commit = options.commit ?? currentCommit(ctx.root);
  renderRootReadme(ctx, docRoot, { generatedAt, commit, sources, cache, copiedPages });

  const manifestEntries = sources.map((source) => {
    const metadata = cache.get(source) ?? null;
    const module = moduleFor(ctx, source);
    const status = metadata ? "documented" : "grouped";
    const doc = metadata
      ? `${ctx.outputRoot}/${source}.md`
      : module
        ? `${ctx.outputRoot}/${module.path}/README.md`
        : `${ctx.outputRoot}/README.md`;
    return {
      source,
      sha256: sha256File(path.join(ctx.root, source)),
      doc,
      status,
      module: module ? module.path : null,
    };
  });

  const manifest = {
    generator_version: GENERATOR_VERSION,
    generator_sha256: sha256File(ENGINE_PATH),
    rule_version: ctx.ruleVersion,
    mode: ctx.mode,
    generated_at: generatedAt,
    commit,
    project_root: ".",
    doc_root: ctx.outputRoot,
    header_root: ctx.headerRoot,
    config: ctx.configRelative,
    config_sha256: ctx.configPath && fs.existsSync(ctx.configPath) ? sha256File(ctx.configPath) : null,
    counts: {
      sources: manifestEntries.length,
      documented: manifestEntries.filter((entry) => entry.status === "documented").length,
      grouped: manifestEntries.filter((entry) => entry.status === "grouped").length,
      modules: ctx.modules.length,
      pages: documented.length + ctx.modules.length + 1 + copiedPages.length,
      copied_pages: copiedPages.length,
    },
    copied_pages: copiedPages,
    files: manifestEntries,
  };
  fs.writeFileSync(path.join(docRoot, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  assertInputsUnchanged(inputsBefore);
  return manifest;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export async function main(argv = process.argv.slice(2)) {
  const parsed = { check: false, help: false, version: false, root: null, config: null };
  const takeValue = (flag, value) => {
    if (value === undefined || value === "" || value.startsWith("-")) fail(`${flag} 需要一个路径参数`);
    return value;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--check") parsed.check = true;
    else if (argument === "--help" || argument === "-h") parsed.help = true;
    else if (argument === "--version") parsed.version = true;
    else if (argument === "--root") parsed.root = takeValue("--root", argv[++index]);
    else if (argument.startsWith("--root=")) parsed.root = takeValue("--root", argument.slice("--root=".length));
    else if (argument === "--config") parsed.config = takeValue("--config", argv[++index]);
    else if (argument.startsWith("--config=")) parsed.config = takeValue("--config", argument.slice("--config=".length));
    else fail(`未知参数：${argument}（使用 --help 查看用法）`);
  }

  if (parsed.help) {
    console.log([
      "用法：node tools/gen_static_docs.mjs [选项]",
      "",
      "  （无选项）        读取配置，将文档原子生成到 outputRoot。",
      "  --check          在临时目录重新生成并比较；过期时退出码为 1，不写工作区。",
      "  --root <path>    项目根目录（默认：本脚本所在目录的上一级）。",
      "  --config <path>  指定 static_docs.config.mjs（默认：脚本同目录；与 --root 同用时优先 <root>/tools，其次脚本目录）。",
      "  --version        打印生成器版本。",
      "  --help, -h       显示本帮助。",
      "",
      `生成器版本 ${GENERATOR_VERSION}；写入规则版本 ${RULE_VERSION}。`,
    ].join("\n"));
    return { status: "help" };
  }
  if (parsed.version) {
    console.log(`static-docs ${GENERATOR_VERSION}`);
    return { status: "version", version: GENERATOR_VERSION };
  }

  const root = parsed.root ? path.resolve(parsed.root) : DEFAULT_PROJECT_ROOT;
  let configPath;
  if (parsed.config) {
    configPath = path.resolve(parsed.config);
  } else if (parsed.root) {
    const candidates = [path.join(root, "tools", DEFAULT_CONFIG_NAME)];
    const engineRelative = path.relative(root, ENGINE_DIR);
    const engineInsideRoot = engineRelative && !engineRelative.startsWith("..") && !path.isAbsolute(engineRelative);
    if (engineInsideRoot) candidates.push(path.join(ENGINE_DIR, DEFAULT_CONFIG_NAME));
    configPath = candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0];
  } else {
    configPath = path.join(ENGINE_DIR, DEFAULT_CONFIG_NAME);
  }
  if (!fs.existsSync(configPath)) {
    fail(`找不到配置文件：${configPath}（使用 --config 指定，或先运行 install_static_docs.mjs）`);
  }

  const config = await loadConfig(configPath);
  const ctx = normalizeConfig(config, { root, configPath });
  const docRoot = path.join(ctx.root, ctx.outputRoot);
  let tempRoot;
  if (parsed.check) {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), BUILD_TEMP_PREFIX));
  } else {
    ensureDir(path.dirname(docRoot));
    tempRoot = fs.mkdtempSync(path.join(path.dirname(docRoot), BUILD_TEMP_PREFIX));
  }
  try {
    if (parsed.check) {
      buildDocs(ctx, tempRoot, baselineGenerationInfo(docRoot));
      const changed = compareTrees(docRoot, tempRoot);
      if (changed.length) {
        console.error(`静态文档已过期（${changed.length} 个路径不同）：`);
        for (const relative of changed.slice(0, 30)) console.error(`  ${relative}`);
        if (changed.length > 30) console.error(`  ... 其余 ${changed.length - 30} 项省略`);
        process.exitCode = 1;
        return { status: "stale", changed };
      }
      console.log("静态文档已是最新");
      return { status: "up-to-date" };
    }

    const manifest = buildDocs(ctx, tempRoot);
    replaceDocsAtomically(tempRoot, docRoot);
    console.log(
      `已生成 ${manifest.counts.documented} 篇文件文档、${manifest.counts.modules} 个模块索引、` +
      `${manifest.counts.sources} 条 manifest（其中 grouped ${manifest.counts.grouped} 条）。`
    );
    return { status: "generated", manifest };
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(ENGINE_PATH);
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`静态文档生成失败：${error.message}`);
    process.exitCode = 1;
  });
}
