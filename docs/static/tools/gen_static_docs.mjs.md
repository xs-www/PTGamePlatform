# `tools/gen_static_docs.mjs`

> 作用：通用静态文档生成引擎：读取项目 static_docs.config.mjs，从源码 @static-doc 注释与 sidecar 提取文档元数据、自动提取符号，生成镜像文件页、模块索引、首页与 SHA-256 manifest，并支持 --check 与原子替换。

- 类型：Node ES 模块

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `GENERATOR_VERSION` | L19 |
| `RULE_VERSION` | L20 |
| `DEFAULT_CONFIG_NAME` | L21 |
| `ENGINE_PATH` | L23 |
| `ENGINE_DIR` | L24 |
| `DEFAULT_PROJECT_ROOT` | L25 |
| `MODES` | L26 |
| `BUILD_TEMP_PREFIX` | L27 |
| `BUILD_BACKUP_PREFIX` | L28 |
| `ALWAYS_SKIP_DIRS` | L29 |
| `HEADER_README` | L30 |
| `DEFAULT_SOURCE_EXTENSIONS` | L32 |
| `DEFAULT_SOURCE_BASENAMES` | L44 |
| `DEFAULT_TYPE_LABELS` | L49 |
| `CONFIG_KEYS` | L76 |
| `PROJECT_KEYS` | L82 |
| `fail(message)` | L84 |
| `toPosix(value)` | L88 |
| `trimBlankLines(lines)` | L92 |
| `cell(value)` | L99 |
| `linkPath(value)` | L103 |
| `relativeLink(fromOutputPath, toOutputPath)` | L113 |
| `normalizeRelative(value, field, { allowDot = true, allowGlob = true } = {})` | L120 |
| `normalizeList(value, field, options = {})` | L136 |
| `isWithin(child, parent)` | L141 |
| `isExcludedOutput(ctx, relative)` | L145 |
| `globToRegExp(pattern)` | L149 |
| `matchesSkip(relative, baseName, pattern)` | L172 |
| `isSourceFile(ctx, name)` | L182 |
| `readArguments(lines, lineIndex, openIndex)` | L193 |
| `functionLabel(name, args, returnType = "")` | L232 |
| `extractJavaScriptSymbols(source, text)` | L237 |
| `extractPythonSymbols(source, text)` | L276 |
| `extractGdscriptSymbols(source, text)` | L312 |
| `EXTRACTORS` | L347 |
| `EXTRACTOR_NAMES` | L362 |
| `extractSymbols(source, text, extractors = EXTRACTOR_NAMES)` | L364 |
| `stripDocComment(line)` | L388 |
| `commentStyleFor(line)` | L402 |
| `stripAnnotatedLine(line, style)` | L419 |
| `parseDocFragment(lines, source)` | L449 |
| `extractAnnotatedDoc(source, text, { scanLines = 120 } = {})` | L459 |
| `parseSidecarDoc(source, content)` | L484 |
| `loadConfig(configPath)` | L496 |
| `normalizeConfig(raw, { root = DEFAULT_PROJECT_ROOT, configPath = null } = {})` | L511 |
| `createContext({ root = DEFAULT_PROJECT_ROOT, configPath = null } = {})` | L666 |
| `readText(absolutePath)` | L679 |
| `walkSourceRoot(ctx, rootRelative, collected)` | L683 |
| `collectSources(ctx)` | L722 |
| `sidecarPath(ctx, source)` | L739 |
| `metadataFor(ctx, source, cache)` | L743 |
| `walkAllFiles(absoluteRoot, collected = [])` | L758 |
| `validateSidecars(ctx, sources)` | L772 |
| `readHeaderContent(ctx)` | L795 |
| `sourceTypeLabel(ctx, source)` | L808 |
| `moduleFor(ctx, source)` | L816 |
| `fallbackRole(source)` | L823 |
| `roleFor(ctx, source, metadata)` | L832 |
| `ensureDir(absolutePath)` | L847 |
| `writeOutputFile(docRoot, relativePath, content)` | L851 |
| `renderSymbolTable(symbols)` | L857 |
| `renderFilePage(ctx, docRoot, source, metadata)` | L867 |
| `renderModuleReadme(ctx, docRoot, module, sources, cache)` | L886 |
| `renderRootReadme(ctx, docRoot, { generatedAt, commit, sources, cache, copiedPages })` | L912 |
| `sha256File(absolutePath)` | L963 |
| `currentCommit(root)` | L967 |
| `inputDigests(ctx, sources)` | L979 |
| `assertInputsUnchanged(before)` | L1002 |
| `treeDigests(root)` | L1010 |
| `compareTrees(expectedRoot, candidateRoot)` | L1018 |
| `replaceDocsAtomically(tempRoot, docRoot)` | L1025 |
| `baselineGenerationInfo(docRoot)` | L1047 |
| `buildDocs(ctx, docRoot, options = {})` | L1064 |
| `main(argv = process.argv.slice(2))` | L1161 |
| `takeValue(flag, value)` | L1163 |

## 契约与约束
- 只读源码、sidecar 与配置；只写 outputRoot，且先写入临时目录再原子替换。
- 项目专属路径、模块、跳过项、首页文案全部来自配置；本文件不硬编码任何项目内容。
- 元数据优先级：源码 @static-doc > docs/static_headers 镜像 sidecar；不读取旧的逐文件策展数据。
- --check 只比较不落盘；提交前必须通过。

模块索引：[tools](./README.md)
