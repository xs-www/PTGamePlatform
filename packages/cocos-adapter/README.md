# @gameplatform/cocos-adapter

Cocos Creator 3.x 可直接使用的 TypeScript 备份 adapter。它通过 `sys.localStorage` 保存游戏声明的不透明存档，不要求引擎内部私有 API。

```ts
import { sys } from 'cc';
import { createGamePlatform } from '@gameplatform/sdk';
import { registerCocosLocalStorageBackup } from '@gameplatform/cocos-adapter';

const platform = createGamePlatform();
registerCocosLocalStorageBackup(platform, {
  storage: sys.localStorage,
  keys: { progress: ['my-game-save'] },
  onRestored: () => reloadGameState(),
});
const context = await platform.ready();
```

- `keys[sourceId]` 必须与游戏 Manifest 的 `backup.sources[].id` 对应，值是该源拥有的 Web Storage 键；adapter 只读取/写入这些键。
- 导出为带来源/版本封套的 JSON `Blob`；恢复前校验封套，写入失败时用内存快照回滚；成功后调用 `onRestored` 让游戏重载运行中的内存状态（门户的 `gp.host.backup.restore` 也走这条路径）。
- 不需要 `cc` 导入即可编译；在 Creator 中把 `sys.localStorage` 传入即可。构建产物在 `dist/`，Core 的 `/api/v1/sdk/cocos.js` 提供它供无 npm 构建的示例使用。
- `test/adapter.test.mjs` 覆盖导出/恢复同字节、来源拒绝、失败回滚与注册。
