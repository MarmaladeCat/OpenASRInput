# OpenASRInput 测试约束

[English](testing.md) | **简体中文**

Linux amd64 安装 bubblewrap、PipeWire、WirePlumber、D-Bus 和 PulseAudio 工具后运行 `sh tests/check_pipewire_sharing.sh`。隔离的虚拟设备同时录音和播放，检查 Input 使用默认和指定麦克风前后的音频连续性。Windows 隔离音频桌面运行 `python tests/test_windows_package.py --shared-audio --package MSI路径`，显式启动 WinMM 录音和静音播放，验证 WASAPI 采集期间两端时钟持续前进，样本不落盘。无音频端点的虚拟机属于阻塞；物理麦克风、蓝牙配置切换及独占设备错误需另测。

本文件是本产品开发与发布的验收约束；测试清单见 [可执行场景](../tests/functional/manifest.json)。
必须能在只克隆本仓库的环境运行，不依赖父仓库或其他产品的源码/解释器。

## 本仓库内启动测试

Python 3.10+；设置网页/面板回归使用 Node/Playwright 测试工具（Node.js 22.13+）。Linux UI 使用 Xvfb，Windows 使用隔离交互桌面；原生桥接还需要对应系统与输入法框架。

```bash
python scripts/test.py list --suite core
python scripts/test.py setup --suite unit
python scripts/test.py run --suite unit --allow-skips
python scripts/test.py setup --suite core
python scripts/test.py run --suite core
python scripts/test.py setup --suite ui
python scripts/test.py run --suite ui
```

`setup` 只在本产品 `.cache/functional/` 建立 Python 测试环境；桌面依赖放本产品 node_modules/，浏览器测试工具放本产品 `.cache/test-lab/ui/`。
实际应用运行仍使用自己的运行时。每次 run 在本产品 test-results/functional/ 下产生新的报告与日志。
`--case <ID>` 可以定位单项，不能用单项通过代表整个产品通过。

`settings-workflow` UI 用例检查返回外观页不丢草稿、状态轮询和设置 API 耗时。轮询失败时应显示状态未知。轮询恢复后，若心跳已过期（距今至少 5 秒），仍应显示输入服务未启动；收到新的运行心跳后才恢复绿灯。

布局辅助测试覆盖全部可见分类页面的中英文、亮暗模式、桌面宽度、360 像素窄屏和 150% 浏览器缩放，包含 1280×720 短窗口；检查选中标签的四边均位于滚动视口内，以及返回外观、重新载入和保存按钮的聚焦及中心点命中。每次在 `test-results/settings-layout-*/` 新目录保存布局测量和带 SHA256 索引的外观、Portal、输入与快捷键截图。浏览器缩放不代表原生混合 DPI 验收。

### Windows 编辑器兼容性

`windows-native` 包含实际 TextBox/RichTextBox/WebView2 操作、已有文字光标时注入 Shift+Space 发起录音请求、在名为 `POWERPNT` 的可丢弃夹具中运行同样控件（`native-office-controls`），以及无桌面的目标/原生选区规则（`native-target-rules`）。同名夹具用于发现按整个进程误选输入路径的问题，不是 Microsoft Office。规则测试覆盖可选接口异常、位置缺失、Office 原生文字选区回退、明确只读拒绝、焦点切换、Unicode 范围替换与写入异常。

空编辑器矩阵将各控件依次重置为空、有文字、再次清空，覆盖 WinForms、WPF、HTML input/textarea、CSS 占位提示、嵌套可编辑段落、真实 CodeMirror（占位组件及聊天框式 CSS 占位提示）和 ProseMirror。直接 Unicode 定稿与预览/修订/定稿分开核验，并检查取消、长定稿、指定选区替换、只读切换及跨编辑器失焦。验证 `inline` 和 `both` 的初稿在无选区的光标处直接显示，前者面板无文字预览行，后者两处文字同步；旧协议在无法确认临时范围时保留仅面板预览。WebView2 库夹具不代表已安装的 OpenChamber、Office 或 WPS 具体版本验收。

原生测试 setup 还需要 Node.js/npm。`tests/windows_editor/web/package-lock.json` 固定仅测试使用的编辑器库，`prepare_windows.ps1` 在产品内安装并打包到 `.cache/functional/windows/editor-web/`。夹具加载本地包，运行时不访问网络；这些依赖不进入产品运行时。

还须核验空白字符之间的光标输入保留前后空格、已有正文光标处的面板预览，以及同轮录音首段定稿确认后恢复行内预览。文本/值基线包含 CSS 占位提示不能证明它是真实正文；预览保护不得依赖编辑器名称或特定提示语匹配。

聊天框夹具对应 [OpenChamber 2.7.1 编辑器](https://github.com/openchamber/openchamber/blob/v2.7.1/packages/ui/src/components/chat/composer/editor/ComposerEditor.tsx)：CodeMirror view 6.43.15、`drawSelection()`、`aria-placeholder` 和绝对定位的 `.cm-line::before` 占位提示。此 WebView2 回归核验对应的编辑器结构，不代表已安装完整桌面应用的验收。

包内原生验收使用本产品测试 Python、设置 `PYTHONPATH=src;tests`，运行 `tests/functional/check_windows_editor.py --bridge '<候选目录>/native/OpenASRInputBridge.exe'`，再加 `--office-host` 重复执行。环境报告记录实际桥接程序集哈希。

合成修饰键测试先关闭桥接，注册线程级 Shift+Space 进行基线检查。保留 `native-editor-hotkeys.json`（或 `native-editor-office-host-hotkeys.json`）：注册错误、修饰键状态和实际 WM_HOTKEY 投递用于区分桌面注入限制与桥接回归。基线失败标为受阻/未完成，验收仍非零退出，不算通过。桥接上下文诊断还提供热键注册及低级钩子安装错误。实体按键仍须单独验收。

面板测试必须覆盖新桥接的第一次 SHOW、重复 SHOW，以及光标位置不变时的 Hide/Show；断言真实窗口坐标和目标焦点保持，不能只测试纯定位函数。具备环境时覆盖混合 DPI 与负坐标显示器。

专用编辑器还包含真实 WPF 文本框，可让可选 Value getter 在写入前或写入后失败，同时保留 TextPattern。核验指定位置的 Unicode 输入、幂等重放、全部确认通道不可用时的面板预览与零写入，以及 WinForms、WPF、Chromium 的只读/恢复切换。无桌面规则分别注入值/文本/选区/计数故障，并在提供者调用中触发焦点变化，运行实际的证据与续写代码。缺少能力不允许绕过明确保护，也不允许重发不确定的写入。

Windows 安装器验收还必须使用隔离的非默认程序目录与配置目录，覆盖原生卸载保留配置、重装和明确删除配置，并核验自定义程序文件与指定数据均被删除。包检查要求在目录计算前查找当前用户登记的安装目录，防止维护时静默回退到默认路径。

解包运行时检查须同时指定可丢弃的 `OPENASR_DATA_ROOT` 和配置文件；已有公共安装根目录可能使运行状态不再写入 APPDATA。Chromium 只读夹具命令独立等待 UIA 发布状态或相应焦点丢失，再检查桥接租约；DOM 修改应答本身不代表辅助功能接口已就绪。

真实 Office 专项必须在已安装 Microsoft PowerPoint 的隔离交互桌面中显式执行：

```powershell
python scripts/test.py setup --suite windows-office
python scripts/test.py run --suite windows-office --execution-host virtual-machine
# 使用本次候选包解出的桥接，而非源码构建的桥接：
python tests/functional/check_windows_powerpoint.py --bridge '<候选目录>/native/OpenASRInputBridge.exe'
```

测试仅在 test-results/ 下新建可丢弃演示文稿，覆盖文本框、空标题占位符、表格单元格、普通视图/备注页、Unicode/段落、仅替换选区、预览修订/取消、长定稿及跨形状/单元格焦点隔离。未安装 PowerPoint 时非零退出并记录阻塞，不算跳过或通过。保留 `native-powerpoint-result.json`、执行器日志和沙盒截图，记录准确 Office 版本与桥接哈希。Office 永久版和 Microsoft 365 分开执行；已有闪烁光标时的实体 Shift+Space 与真实麦克风须在桥接协议测试之外另验。

独立的 `powerpoint-comments` 用例在另一份可丢弃本地演示文稿中打开真实“审阅 → 新建批注”编辑框，检查 Unicode 输入、选区替换、定稿幂等、取消和与幻灯片文字的焦点隔离。演讲者备注不能替代审阅批注。即使当前 Office 版本未暴露可编辑批注，也应保留 `native-powerpoint-comments-result.json` 和执行日志。验证包内桥接使用 `check_windows_powerpoint.py --comments --bridge '<candidate>/native/OpenASRInputBridge.exe'`；实体机执行时添加 `--execution-host physical`。

`powerpoint-notes`（`check_windows_powerpoint.py --notes`）独立执行备注页及普通视图演讲者备注检查。即使幻灯片文字验收先失败，也会单独产生 `native-powerpoint-notes-result.json`。

切换备注视图或通过 COM 选择文字后，应先观察到预期 UIA 文档/选区及稳定焦点身份，再执行 BEGIN。仅固定等待可能绑定到旧编辑器。这项夹具就绪前置条件不得重试已返回 stale 的 SHOW/COMMIT，也不得削弱产品的焦点切换撤销机制。

`powerpoint-paragraphs`（`check_windows_powerpoint.py --paragraphs`）独立验证 CR/LF/CRLF、前后文/格式完整性和实际 Office 选区后端。同时把指定桥接程序集加载到测试进程，用真实 COM 代理验证原生选区 fallback；这些检查与管道协议提交分开记录。验证选区替换、光标折叠和连续输入，不假定 COM 代理相等就能代表 owner 身份。无桌面规则覆盖稳定 owner 标识、同文字不同 owner 隔离、独立选区能力和折叠结果不明时不重试。保留 `native-powerpoint-paragraphs-result.json` 及日志。

## 必须覆盖的行为

故障恢复覆盖录音及等待定稿时的回环 TCP 突然断开、两种状态下关闭应用，以及随后正常的新一轮。检查采集停止、原生租约和预览释放、会话任务清空、没有迟到或重复提交。合成采集与进程强制终止不代表实体麦克风或真实断电验收。全新安装从空的新旧数据位置开始；保留数据重装的夹具只在本轮内创建。

录音时限回归覆盖延迟 ready、ready 前到达截止时间、预缓存/尾帧顺序上传，以及累计 295 秒边界的完整样本截取（含停止时尾帧）。通过注入时钟或缩小样本预算确定性验证边界；这些合成检查与真实时长的麦克风验收分别记录。

使用较短协商上限重复验证：创建／ready 快照一致、超限预录音上传前失败、audio.end 发生时已经等待中的 receive 采用定稿截止时间。覆盖旧能力未知、全部预览时机、直接／空 final 及有序前缀替换。设置 UI 保留能力、显示当前上限和时机，并在双语切换时保留草稿。公开 `tests/portal_contract_probe.py` 用本产品 Python 访问一次性 Portal，不导入 Portal 内部或操作原生输入目标。

| 层次               | 必测内容                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------- |
| unit / core        | 录音轮次、连接卡与密钥隔离、预览/revision/final、失焦与取消、配置热更新、快捷键不重复/不吞普通输入            |
| UI                 | Settings、Portal 卡、麦克风校准页面；音频/上游用合成夹具                                                      |
| 原生 / 安装 / 服务 | Linux 的 Fcitx4/X11、Fcitx5/IBus 与 X11/Wayland；Windows UI Automation 原生编辑器；必须使用本次候选包中的桥接 |
| 性能               | 开始录音至 ready、首个 partial、结束至稳定上屏、事件丢失/重复数、长录音内存                                   |

包级检查入口示例（须先构建匹配平台的候选包）：

```bash
python tests/test_portable_deb.py .cache/build/artifacts/linux/amd64/auto/openasrinput_1.4.0_amd64.deb
```

## 结果规则

- 测试失败返回非零；环境、依赖或真实设备不足记录为阻塞，不能改为 passed。
- unittest 的 skipped 计入报告，状态为 incomplete；默认返回非零。日常 `--allow-skips` 可允许退出成功，但报告仍不完整，不能作为平台发布验收。
- 仅测试模拟上游/合成音频时，只能声明业务/协议通过，不能声明真实识别、真实麦克风或实机输入通过。
- 发布目标按 OS、CPU、桌面/输入框架、安装形态分别验收。未测的平台不能复制其他平台的通过状态。
- 构建后源码、依赖锁或资源变化应重新确认候选包与源码的一致性。不能用历史报告替代当前候选。
- 测试使用临时 HOME、端口、配置、数据库和虚构 Key，不访问正式用户数据，不重启用户桌面/输入法。

## 性能回归约束

同一机器/系统/解释器/依赖、固定输入和固定资源哈希；固定 CPU 线程与服务配置。
先预热，再交错运行基线与候选各至少 5 次，记录全部原始样本以及中位数、p95、错误率和峰值内存。
功能与准确率必须同时满足。核心指标中位数劣化超过 10% 或 p95 超过 15% 时，阻止“性能无退化”结论并调查；噪声或样本不足标为未确认。
`core` 的整套执行耗时只是回归耗时，不能代替用户操作延迟或真实 ASR RTF。
基线、测量报告和性能采样放 test-results/，不在源码中保存旧产品发布状态。

## 测试环境归属

Dockerfile、Compose 模板、测试脚本与依赖锁属于可复现源码，可以提交。
容器导出、镜像层、VM 磁盘、ISO、快照、配置秘密、录音和运行报告均放 `.cache/` 或 test-results/，不得纳入 Git。
仅回收本次测试创建的进程、容器和卷；共享 VM 必须隔离实例与正式数据。

## 使用手册配图来源

`docs/images/linux-settings.png`：1.0 源码设置服务，Linux amd64/Chrome，无输入守护进程；`windows-settings.png`：1.0.0 MSI 解包运行的私有 Python 设置服务，Windows 11 amd64/Edge。两图均使用临时 input.json 和浏览器 profile，进入“输入与快捷键”后直接捕获页面，不修改界面像素。

演示只验证配置页面和平台布局，未启动用户输入法、采集真实麦克风或原生上屏。Windows 图保留旧 Alt+Z 提示，手册说明实际 Alt+X。重新取图时使用新临时目录和回环端口，检查无路径/Key 后再替换公开图；原始脚本与日志留 test-results/。
