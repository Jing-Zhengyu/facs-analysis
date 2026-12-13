# 1.31.29 拖入文件夹报错修复验证记录

## 现象

把文件夹拖进离线工作台，状态栏出现英文错误：

> A URI supplied to the API was malformed, or the resulting Data URL has exceeded the URL length limitations for Data URLs.

## 原因

这是 Chrome 的 `EncodingError`：页面以 **file://** 打开时，Chrome 禁止通过 `DataTransferItem.webkitGetAsEntry()` 得到的 FileSystemEntry 读取文件/目录（`entry.file()`、`readEntries()` 都失败）。离线报告正好是双击 `file://` 打开，所以拖文件夹必然触发。

## 改动（`fcs-import.js` 的 `collectDrop`）

- 每个 `DataTransferItem` 在 drop 处理期间同步请求两样东西：
  - `getAsFileSystemHandle()`（标准 File System Access API，Chrome/Edge 86+）；
  - 原来的 `webkitGetAsEntry()` 与 `getAsFile()` 作为回退。
- 遍历顺序：普通文件仍直接用 `getAsFile()`（file:// 下可用、最快）；文件夹优先用 handle：
  `handle.kind==='file'` → `handle.getFile()`；`'directory'` → `for await (const child of handle.values())` 递归，relativePath 保留层级。
- handle 为空（浏览器不支持或拒绝）时回退旧 entry 遍历。
- 两种遍历抛出的 `EncodingError` / 含 “Data URL” 的错误统一转成中文提示：
  “Chrome 不允许在本地文件（file://）页面里读取拖入的文件夹。请改用‘导入 FCS’选择文件夹里的 FCS 文件，或把页面放到本地服务器（http）上打开后再拖文件夹。”
- 普通 FCS 文件的拖放路径未改：仍是 `getAsFile()` + 大小校验。

## 验证

- 用伪造的目录 handle（含子目录）调用 `FacsFcsImport.collectDrop`：返回 `batch/a.fcs`、`batch/sub/b.fcs`，层级与文件对象正确。
- 用会抛 `EncodingError` 的旧 entry 调用：返回上述中文提示，不再是原始英文错误。
- Chromium 中 `DataTransferItem.prototype.getAsFileSystemHandle` 为 function。
- `pytest tests`：见下方结果。

## 局限

- 若浏览器既没有 handle API、旧 entry 又被 file:// 限制，文件夹拖入只能给出提示，仍需用“导入 FCS”按钮或 http 方式打开。这是 Chrome 的安全限制，不是应用能绕过的。
- `getAsFileSystemHandle()` 在部分 Chrome 版本的文件协议下也可能被拒，同样落到提示分支。

## 版本

1.31.29；内置空白工作台同步重建。
