"""Translate application notices at the display boundary, never preedit or commits."""

from ..desktop_window import chinese_desktop

_ENGLISH = {
    "Portal 尚未设置有效的默认识别配置。请在 Portal 管理页添加配置并设为默认。": "Set a default recognition profile in Portal.",
    "Portal 接入 Key 无效。请打开 OpenASRInput 设置检查连接信息。": "Invalid Portal key. Check your connection in Input settings.",
    "识别服务当前繁忙，请稍后按 Shift+Space 重试。": "The recognizer is busy. Press Shift+Space to retry later.",
    "无法连接 Portal。请确认服务已启动，并在设置中检查 Portal 地址。": "Cannot connect to Portal. Check the service and its address in Settings.",
    "语音输入启动失败，请检查设置。": "Cannot start dictation. Check Settings.",
    "音频缓存已满，已停止录音；请检查后端连接后重试": "Recording stopped: audio buffer full. Check your connection and retry.",
    "麦克风意外停止，已结束本轮录音": "Recording ended because the microphone stopped.",
    "麦克风正在被语音输入或校准使用，请先结束当前录音。": "Microphone in use. Finish recording or calibration first.",
    "麦克风不可用或无法确认身份，请检查系统默认输入设备；不能使用扬声器监听源。": "Microphone unavailable. Check the default input device.",
    "请在设置页重新选择 Windows 麦克风": "Select your Windows microphone again in Settings.",
    "系统默认麦克风不可用，请检查 Windows 输入设备设置": "Default microphone unavailable. Check Windows input settings.",
    "已录音频超过此配置的有效上限，请重新开始较短录音": "Recording limit exceeded. Start a shorter recording.",
    "选区已变化，未开始文本修改": "Selection changed. Editing did not start.",
    "选区超过 16000 字符，请缩小选区": "Select at most 16,000 characters.",
    "输入目标已变化，未修改原文": "Input target changed. Text unchanged.",
    "没有识别到修改指令，未修改原文": "No edit instruction detected. Text unchanged.",
    "修改指令过长，未修改原文": "Edit instruction too long. Text unchanged.",
    "文本修改模型尚未配置": "Set up a text editing model first.",
    "请在设置 → 文本指令修改中选择模型卡": "Choose a model under Settings → Voice text editing.",
    "请补全模型卡的 API 地址和模型": "Enter the API address and model on the model card.",
    "请在设置 → 文本指令修改中填写 DeepSeek API Key": "Enter your DeepSeek API key under Settings → Voice text editing.",
    "选区或语音指令为空、过长，未修改原文": "Selection or instruction empty or too long. Text unchanged.",
    "文本模型返回内容过长，未修改原文": "Model response too long. Text unchanged.",
    "文本模型返回结果不完整、为空或过长，未修改原文": "Invalid model response. Text unchanged.",
    "无法连接文本模型或请求超时，未修改原文": "Text model unavailable or timed out. Text unchanged.",
    "文本模型响应格式无效，未修改原文": "Invalid model response format. Text unchanged.",
}


def native_notice(message):
    if chinese_desktop():
        return message
    if message.startswith("尚未配置当前 Portal 接入 Key。"):
        return "Set a Portal key under Settings → Speech recognition."
    prefix = "Portal 尚未配置识别档案「"
    suffix = "」。请在 Portal 管理页添加并保存配置。"
    if message.startswith(prefix) and message.endswith(suffix):
        profile = message[len(prefix) : -len(suffix)]
        return f"Add and save the missing profile “{profile}” in Portal."
    for source, target in (
        ("文本提交失败: ", "Could not insert text: "),
        ("光标预编辑不可用: ", "Inline preview unavailable: "),
    ):
        if message.startswith(source):
            return target + message[len(source) :]
    return _ENGLISH.get(message, message)
