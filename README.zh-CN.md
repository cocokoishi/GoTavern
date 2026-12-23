# GoTavern

[English](README.md) · [下载 Beta 2](https://github.com/cocokoishi/GoTavern/releases/tag/v0.1.0-beta.2) · [安装手册](docs/INSTALLATION.md) · [兼容性清单](docs/compatibility-matrix-1.19.1.md)

**GoTavern 是 SillyTavern 1.19.1 的 Go 服务端。** 它保留原版网页界面，直接读写原有的角色卡、聊天记录、世界书和预设。完整发行包内含网页资源与分词器数据，无需安装 Go、Node.js 或 npm。

## 选一个安装方式

| 你的情况 | 建议 |
|---|---|
| 初次使用，想先试一试 | 把完整发行包解压到空目录，启动后打开浏览器。 |
| 已经在用 SillyTavern 1.19.1 | 先停服和备份。在副本上切换服务端，验证读写和回退后再动原目录。 |
| 想保留完全独立的两套环境 | 按[复制迁移说明](docs/INSTALLATION.md#6-migrating-an-existing-sillytavern-installation)使用 `gotavern migrate`。复制过程只读源目录。 |
| 用 Docker 部署 | 选用 Linux amd64 镜像，给 `/data` 挂载持久卷。 |

**Beta 2 是[当前正式版](https://github.com/cocokoishi/GoTavern/releases/latest)。** 安装脚本默认下载此版本，Docker 的 `latest` 也指向它。下方命令固定使用 `v0.1.0-beta.2`，便于在后续版本发布后复现本次安装。

### 下载和校验

在[发行页](https://github.com/cocokoishi/GoTavern/releases/tag/v0.1.0-beta.2)的 Assets 中下载与你的操作系统、处理器对应的文件，以及同一页的 `checksums.txt`。GitHub 自动生成的 Source code 压缩包只包含源码。

| 系统 | Intel 或 AMD 64 位处理器 | ARM64 |
|---|---|---|
| Windows | `gotavern-windows-amd64.zip` | `gotavern-windows-arm64.zip` |
| macOS | `gotavern-darwin-amd64.tar.gz` | `gotavern-darwin-arm64.tar.gz`，适用于 Apple 芯片 |
| Linux | `gotavern-linux-amd64.tar.gz` | `gotavern-linux-arm64.tar.gz` |

按[手动校验步骤](docs/INSTALLATION.md#verify-a-manual-download)核对 SHA-256。如果文件名或哈希不匹配，请先停止安装，重新下载对应版本。

### 在空目录启动

解压后保留 `src/tokenizers/` 和可执行文件的相对位置。Windows 双击 **Start.cmd**。Linux 或 macOS 在解压目录执行 `./start.sh`。默认地址为 [http://127.0.0.1:8000/](http://127.0.0.1:8000/)。首次启动会创建配置和数据目录。

也可以在空目录中用安装脚本下载并校验发行包。

**Linux 和 macOS**

```sh
curl -fsSLo install.sh https://raw.githubusercontent.com/cocokoishi/GoTavern/v0.1.0-beta.2/install.sh &&
sh install.sh --version v0.1.0-beta.2 && ./start.sh
```

**Windows PowerShell**

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/cocokoishi/GoTavern/v0.1.0-beta.2/install.ps1 -OutFile install.ps1 -ErrorAction Stop
.\install.ps1 -Version v0.1.0-beta.2
.\Start.cmd
```

### Linux 同机实测

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/benchmark.svg">
  <img src="docs/assets/benchmark-light.svg" alt="同一台 Linux amd64 主机。GoTavern 与原版 Node 服务的启动耗时分别为 30 ms、9,886 ms，驻留内存为 22.9 MB、1,268 MB，GET /version 耗时为 0.311 ms、27.04 ms，GET / 耗时为 3.25 ms、9.87 ms。图中各项均为中位数。" width="1200">
</picture>

[同机测试记录](https://github.com/cocokoishi/GoTavern/actions/runs/51182500941)使用 Linux amd64 发布包和全新目录，关闭扩展与自动连接。启动耗时取 3 轮中位数，统计到 `/version` 首次返回 200 为止。图中内存在服务就绪和完成 60 次请求后各采样一次。测试不含网页渲染和模型推理。历次测试的主机与配置不同，这组结果只用于同机对照，无法说明相较旧版 GoTavern 提升了多少。

另一轮测试持续 10 分钟，末次采样时 Go 的驻留内存为 **22.1 MB**，Node 为 **334.8 MB**。[实测方法](docs/performance.md) · [发布验证与八账号测试](docs/beta2/same-sha-evidence.md)

### 从原版切换到 GoTavern

1. 关闭 Node 服务端，备份 `config.yaml`、所有数据根目录、自定义分词文件和扩展。先复制一套用于演练。特别检查配置中的绝对路径，避免副本仍写入原目录。
2. 在独立目录解压发行包。执行 `./gotavern version --json`，确认上游版本为 `1.19.1`，提交与[项目锁定的上游提交](upstream/SILLYTAVERN_COMMIT)一致。如果原版来自 Git，进原目录用 `git rev-parse HEAD` 核对。其他上游版本需要单独验证。
3. 将 `gotavern` 或 `gotavern.exe` 与 `src/tokenizers/` 的全部内容复制到原版副本中的同名位置。保留原有 `server.js`、启动脚本、依赖和 `public/`。只复制可执行文件可能导致分词结果变化。
4. 在目标目录执行 `./gotavern assets verify`，通过后再运行 `./gotavern`。Windows PowerShell 对应命令为 `.\gotavern.exe assets verify` 和 `.\gotavern.exe`。
5. 用原来的浏览器配置和网址打开两个聊天，只在其中一个写入测试消息。重启后确认消息仍在，另一个聊天没有变化。多账号用户还应在各自账号检查一次。

**任何时候都只让一个服务端写同一套数据。** 切回 Node 时，先停 GoTavern，备份切换后的状态，再用原来的启动脚本和路径运行对应版本的 Node。重新打开刚才保存的聊天。只有需要撤销新改动时才恢复旧备份。可逐条核对[切换与回退清单](docs/beta2-drop-in.md)。

### Docker

以下命令适用于使用默认网桥的 Linux amd64 主机。服务绑定到本机回环地址，配置保存在 `/data/config.yaml`，用户数据保存在 `/data/data/`。

```sh
docker run -d --name gotavern --restart unless-stopped \
  --publish 127.0.0.1:8000:8000 \
  --add-host host.docker.internal:host-gateway \
  --mount type=volume,src=gotavern-data,dst=/data \
  ghcr.io/cocokoishi/gotavern:v0.1.0-beta.2 &&
curl --noproxy '*' -fsS --max-time 5 --retry 10 --retry-delay 1 --retry-all-errors \
  http://127.0.0.1:8000/version
```

检查命令使用 [curl 7.71 或更高版本](https://curl.se/docs/manpage.html#--retry-all-errors)，会在服务启动期间重试。若容器健康但浏览器收到 403，请对照[容器部署说明](docs/INSTALLATION.md#10-docker)检查网关地址和白名单。更换镜像时沿用同一数据卷。全局扩展目录需要另行挂载。

## 兼容性与性能

- **对齐范围**以 [1.19.1 的原版记录](tests/oracle/1.19.1/)、[两版差异](docs/beta2/oracle.md)和[兼容性清单](docs/compatibility-matrix-1.19.1.md)为准。`/version` 返回浏览器所需的 SillyTavern 信息。查看 GoTavern 构建信息请运行 `gotavern version --json`。
- **扩展**覆盖[锁定版本的测试集](tests/browser/third-party-extensions.lock.json)与[部分实用场景](docs/extension-route-coverage.md)。同时启用 [Horae 和 Narrative Agent](docs/beta2/oracle.md#why-the-relay-request-can-change-size) 时，刷新页面可能改变提示词内容。任意 Node 服务端插件、依赖这些插件的 LittleWhiteBox 后台任务与 Exa 代理、进程内本地模型推理仍需原版环境。
- **重命名 OpenAI 预设**后，请等页面提示“预设已更新”（`Preset updated`）再导出。过早下载的文件可能只有 `extensions`，缺少温度等设置。详见[导出对照](docs/beta2/oracle.md#export-after-rename)。
- **停止生成**时，浏览器和测试服务分别检查停止事件与断连。[分步生成扩展](docs/beta2/oracle.md#follow-up-generations)可能发起后续请求，重试前请先检查聊天中有没有新回复。
- **翻译**支持 [DeepL 正式程度](docs/beta2-drop-in.md#deepl-formality)。修改 `config.yaml` 中的 `deepl.formality` 后需重启。环境变量 `SILLYTAVERN_DEEPL_FORMALITY` 优先，即使值为空也会覆盖配置。另见[六种翻译服务的实测范围](docs/beta2-drop-in.md#translation-services)。Google 和 Bing 翻译接口尚未实现。
- **角色与个人头像**可以上传 [AVIF 静态图](docs/beta2-drop-in.md#what-the-checks-cover)。测试已核对透明度、普通裁剪、重启和切回原版后的读取。动画与 HDR 图片请另行检查。
- **数据验证**使用合成数据和原版创建的安装目录。[GOAL.md 第 14 节](GOAL.md)规定的长期私人数据验证尚未完成。先备份再切换。
- **缓存优化**的[单独对照](docs/beta2/performance.md)覆盖重复处理 229 个请求的服务端耗时、分配量和缓存成本。浏览器渲染、网络延迟和模型生成时间需要分别测量。

## 开发与许可

请先阅读[架构](ARCHITECTURE.md)、[语义兼容标准](docs/SEMANTIC-COMPATIBILITY.md)和[验证流程](docs/development-loop.md)。项目采用 [AGPL-3.0](LICENSE)，发行包附带[第三方声明](THIRD_PARTY_NOTICES.txt)。
