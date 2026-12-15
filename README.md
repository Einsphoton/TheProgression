# The Progression

The Progression 是基于 [AI Music Studio](https://github.com/pierrecinema/ai-music-studio) 的桌面 DAW，支持音频与 MIDI 编辑、混音和多引擎音乐生成。

<img src="apps/desktop/src/renderer/src/brand/logo.png" alt="The Progression 标识" width="90" />

## 安装

在 [GitHub Releases](https://github.com/Einsphoton/TheProgression/releases) 下载对应平台的安装包。

| 平台 | 安装包 |
| --- | --- |
| Windows x64 | `TheProgression-<版本>-windows-x64-setup.exe` |
| macOS Apple silicon | `TheProgression-<版本>-macos-arm64.dmg` |

第一版使用 Windows 未签名安装包和 macOS 临时签名（ad-hoc）。macOS 在「设置 → AI 引擎」安装核心后端需要 Python 3.11 或 3.12。正式签名和公证需要开发者证书。

## 在线更新

桌面应用启动后会自动检查本仓库的 GitHub 正式版本，运行期间每 24 小时再检查一次。也可打开「设置 → 更新」点击「立即检查」。发现新版本且有适合当前设备的安装包时，应用会弹出提示。

Windows 可在应用内下载，保存工程后点击「重启并安装」。macOS 点击提示中的「下载安装包」下载新版 DMG，再将应用拖入「应用程序」替换旧版。已安装 v0.1.0 的用户也可以从 [GitHub Releases](https://github.com/Einsphoton/TheProgression/releases) 下载新版。

## 生成音乐

在「创作音乐 → 模型」中切换引擎。生成结果会进入素材库，可再导入 Studio 工程。

- **ACE-Step 1.5** 在「设置 → AI 引擎」安装核心后端和 ACE-Step 1.5。首次使用会下载模型。
- **ACE Music V1 Flash** 安装并启动 [ACE Music](https://acemusic.ai) 应用，然后在模型列表选择 ACE Music v1 Flash。上游说明需要 NVIDIA 显卡。
- **YuE2** 直接连接加载了 YuE2 权重的 yue2.cpp 服务。默认地址为 `http://127.0.0.1:8087`，具体命令见 [YuE2 连接说明](docs/progression-engines.md)。

当前基座已合入 AI Music Studio 1.0.122，并同步了截至 1.0.127 的创作草稿保留、模型许可提示和快速人声分离安装修复。

## 开发与打包

安装 Node.js 22（含 npm）后，在桌面版仓库根目录双击启动开发版。

| 平台 | 启动文件 |
| --- | --- |
| Windows | `Start-Dev-Windows.bat` |
| macOS | `Start-Dev-macOS.command` |

也可以在根目录执行 `node start-dev.cjs`。如果正式版正在运行，请先退出。首次启动会下载开发依赖和 Electron，随后打开应用窗口。保存前端代码后会自动刷新，修改主进程或预加载代码会重启 Electron。启动日志保留在终端，按 F12 可以打开开发者工具。AI 后端和模型可从「设置 → AI 引擎」安装。

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm --filter desktop typecheck
pnpm --filter desktop test
```

可用 `pnpm build:win` 或 `pnpm build:mac` 本地打包，输出在 `dist/`。GitHub Actions 在 `main`、`codex/**` 的推送及指向 `main` 的 PR 上构建两套安装包。在 Actions 对应运行的 Artifacts 中可下载。`main` 上首次构建的桌面版本会发布 GitHub Release。也可用与 `apps/desktop/package.json` 版本一致的 `v*` 标签重建发布。原生 CI 会构建并包含 VST3 宿主。

## 合入上游版本

为新 checkout 添加上游 remote，已存在 `upstream` 时从第二行开始。

```sh
git remote add upstream https://github.com/pierrecinema/ai-music-studio.git
git fetch upstream '+refs/tags/v*:refs/tags/upstream/v*'
git switch -c codex/sync-upstream main
git merge --no-ff upstream/v<上游版本>
```

把实际的上游标签替换进去。处理冲突时核对 The Progression 的产品身份、引擎适配和发布配置。在合入 `main` 前检查两个平台的安装包、真实生成与旧工程重开。向自己的仓库推送分支或指定的 The Progression 标签即可，避免把上游所有标签一起推送。

## 许可

基于 pierrecinema 的 AI Music Studio，沿用 [GPL-3.0](LICENSE)。各 AI 引擎及模型的许可由其各自项目提供。
