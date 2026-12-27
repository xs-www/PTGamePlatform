# 静态文档源码注释约定

本目录（`docs/static_headers/`）是生成静态文档的元数据来源；`docs/static/` 是生成产物，禁止手改。

## 源码注释块

在重要源码前 120 行内写：

```gdscript
## @static-doc
## 作用：一句话说明文件职责。
##
## ## 契约与约束
## - 需要长期成立的约束。
## @end-static-doc
```

JavaScript 用 `//`，Python/PowerShell 用 `#`，SQL/Lua 用 `--`，Markdown/HTML 用 `<!-- -->`。
`作用：`（或 `role:`）是唯一必填字段；其余内容按 Markdown 原样拼入生成页。

## sidecar（镜像文件）

JSON、`.tscn`、`.tres` 等不适合写注释的格式，在 `docs/static_headers/<源码相对路径>.md` 写同样内容：
不要写 `@static-doc` 标记，直接以 `作用：...` 开头。源码注释优先于 sidecar。

## 命令

```powershell
node tools/gen_static_docs.mjs
node tools/gen_static_docs.mjs --check
```

提交前必须让 `--check` 通过。完整格式、示例与提取器边界见技能的 `references/annotation-format.md`。
