# OpenASRInput 1.14.0 版本说明

[English](release.md) | **简体中文**

ready 等待覆盖 Portal 排队和初始化预算，预录缓存有界为 60 秒。各启动方式使用同一 OpenASR 身份数据目录，包启用状态与配置放在一起。

本版增加按需启动的本地与远程设置入口、密码登录和“退出设置”。主题商店支持导入 OpenASR Theme v1 文件，每款主题包含亮暗两套配色。

使用 `_Wanxiang.zip`（Windows）或 `_Wanxiang.deb`（Linux）时，请按 [万象完整包指南](https://github.com/MarmaladeCat/OpenASRInput/blob/main/docs/installation.zh-CN.md#可选万象完整包) 操作。先核对配套 `.sha256`，Windows 请完整解压 ZIP 并运行 `Install.cmd`。

Input 需要本机或远程 [OpenASRPortal](https://github.com/MarmaladeCat/OpenASRPortal)。请从 [Portal 下载页](https://github.com/MarmaladeCat/OpenASRPortal/releases) 获取并按照 [配置手册](https://github.com/MarmaladeCat/OpenASRPortal/blob/main/docs/user-guide.zh-CN.md) 设置。Input Release 是合体安装包的计划分发入口；每个安装包配同名 `.sha256`，每份仅含该包的一行校验记录。

## 识别与设置

设置按需打开独立系统 WebView 窗口，也可回退到浏览器。侧栏与正文采用低对比度分隔线，隐藏页面暂停状态查询，恢复可见时立即刷新。

设置页面采用侧栏、紧凑工具栏和分组卡片，统一亮暗主题。点击标志返回外观页且保留未保存编辑；窄屏导航区继续显示版本和输入服务状态。工具栏实测本机设置 API 的 HTTP 往返耗时，与 Portal 识别时延区分。状态查询失败时显示输入服务状态未知，恢复后重新显示实际状态。

Input 支持 Portal 的 DeepSeek 语音识别档案，协商 120 秒录音上限，停止后返回完整文字。DeepSeek API Key 配置在 Portal，Input 仍使用 Portal 客户端 Key；该上游没有录音中预览或会话热词。详见[使用手册](user-guide.zh-CN.md#14-deepseek-语音识别)。

录音轮次使用 295 秒与协商档案上限的较小值，包括 Portal 就绪前采集和停止尾帧。核对创建／ready 快照，超限预缓存在上传前拒绝。收尾会更新已等待中的 receive 截止时间。设置显示真实预览时机和当前录音上限，有序公共 final 仍只提交原生目标一次。

本地设置页采用独立且由服务端校验的有效期：默认 20 分钟，可在外观页修改，0 表示不限时。刷新不续期。到期后浏览器允许则关闭标签页，否则显示不可操作的过期提示；重新打开设置会创建新会话，不停止听写。

设置页改用中英文语言下拉框，切换时保留正在填写的表单。组合包中的 Portal 管理界面新增上游就地编辑、面板内连接测试结果及代理可用性与耗时测试。

组合包包含 Input 1.14.0 和独立版本的 Portal 1.14.0，支持百炼/Soniox 真正流式识别、Boson AI Higgs STT，以及每上游独立 HTTP/HTTPS 代理选择。选择 Boson 档案后按语段接收定稿文字，该提供商不返回逐字预览；Input 识别协议仍为 v1。

Windows x64、Linux amd64/ARM64 合体安装、OpenASR 公共根目录下的私有用户配置、旧配置迁移、安装后按需首次设置，以及右上角中英文切换，详见 [安装说明](installation.zh-CN.md)。

Windows 目标识别容忍可选 UIA 值/位置能力缺失，并增加 PowerPoint 原生文字选区回退。Office 写入绑定当前焦点文档窗格，同进程中的普通控件使用各自的输入路径。缺少 UIA 文本范围时仅在面板预览，并通过核验后的原生选区提交。真实 Office 兼容性仍须按照具体版本完成[验收流程](testing.zh-CN.md)。

Windows 自定义编辑器输入独立核验可选的值、文本和光标能力，也处理写入后提供者接口失败的情况；提供者查询结束后重新检查焦点。完全没有可靠确认基线时，字符输入路径在发送文字前报告失败；不重复不确定的写入。

渲染器编辑框（包括占位提示和嵌套段落控件）在只有光标、没有明确文字选区时，先将临时识别文字显示在面板，不论框内为空还是已有文字；稳定文字仍直接输入原光标处。首段定稿确认后，文本/光标检查点匹配时后续预览可恢复行内更新；明确文字选区也可使用行内预览。这样避免修改不可靠的空 UIA 范围或误把占位提示当作正文。焦点保护与定稿去重继续生效。

Windows 单独安装在维护与卸载时恢复自定义程序目录。选择卸载并删除配置时，使用已登记的实际安装位置，不再回退到默认程序路径。

本产品版本与包工具元数据统一为 1.14.0，公开识别协议保持 v1。全部文档提供英文默认入口及对应中文链接。

## 本版能力

PowerPoint 的 `mdiClass` 和 `paneClassDC` 文档窗口均使用 Office 选区接口，保留段落换行与前后文。原生 fallback 使用幻灯片/形状标识校验所属对象，不依赖 COM 代理相等，并利用可用的选区接口保持光标身份。Windows 预览窗口首次显示保留已计算的光标相对位置。热键诊断区分注册/钩子错误与合成按键投递限制。

- 通过 Portal 统一识别，支持预编辑、稳定定稿、正常收尾与取消。
- Linux IBus/Fcitx5/Fcitx4 原生桥接，以及 Windows 独立桥接。
- 设置网页提供外观、输入框架、麦克风、Portal 连接、个人热词与文本指令修改。
- 输入目标和录音轮次隔离，识别账本与提交 ACK 防止重复/错目标提交。

## 下载与阅读

独立包为 `OpenASRInput_1.14.0_linux_amd64.deb`、`OpenASRInput_1.14.0_linux_arm64.deb` 或 `OpenASRInput_1.14.0_windows_amd64.msi`。组合包追加所含 Portal 的版本：`OpenASRInput_1.14.0_windows_amd64_OpenASRPortal_1.14.0.msi`，或 `OpenASRInput_1.14.0_linux_<架构>_OpenASRPortal_1.14.0.deb`。Linux 合体 DEB 以 `openasrinput-portal` 管理两个应用，安装、替换和卸载交由 APT。安装包自带私有 Python，Linux 仍需对应桌面输入法框架。

GitHub Release 附件只保留软件包及每包一个同名 `.sha256`，每份只含一行校验记录。在线阅读[使用手册](user-guide.zh-CN.md)和[安装说明](installation.zh-CN.md)。本地构建目录保留完整文档归档、manifest.json 和 SHA256SUMS；构建清单不代表平台认证。

## 兼容与升级

Fcitx4 仅用于 X11；Wayland 按桌面和框架单独验收。不同应用的原生输入能力可能不同。demo 不向真实应用上屏。升级前退出应用、备份本地配置，保留已有 Portal Key；旧活动会话不续传。

Linux Alt+Z / Windows Alt+X 在无选区或不支持选区读取时退回普通听写；可选 UIA 查询失败不再阻止有效编辑目标。设置页明确两个平台的快捷键。普通听写清除中文 `。！？` 后填充空格，保留英文词间空格和换行。见[可选万象完整包与清理说明](installation.zh-CN.md)。

尚未验证的系统、原生目标、安装升级和真实录音须在交付验收中列明。后续版本在此按版本记录用户可见变化和兼容要求，不加入日常开发日志。
