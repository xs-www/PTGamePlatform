# `tools`

> 静态函数文档通用生成器与 GamePlatform 项目配置。

## 文件索引

| 文件 | 职责 | 文档 |
| --- | --- | --- |
| `gen_static_docs.mjs` | 通用静态文档生成引擎：读取项目 static_docs.config.mjs，从源码 @static-doc 注释与 sidecar 提取文档元数据、自动提取符号，生成镜像文件页、模块索引、首页与 SHA-256 manifest，并支持 --check 与原子替换。 | [查看](./gen_static_docs.mjs.md) |
| `static_docs.config.mjs` | GamePlatform 静态文档配置：扫描根、模块契约、跳过项、首页与分组职责。 | [查看](./static_docs.config.mjs.md) |

## 模块契约

- 生成产物 docs/static 由引擎维护，禁止手改；--check 在临时目录重生成且不写工作区。
