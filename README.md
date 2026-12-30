# RAGE-PROMPTER for Pi

[barretV/RAGE-PROMPTER](https://github.com/barretV/RAGE-PROMPTER) 的 **Pi coding agent 适配版**。

干净的 prompt 进去，SWARMLORD 的暴走 rant 出来 —— 每个文件名、数字、约束原封不动 —— 然后照常执行。

> 原版为 Claude Code 写，依赖 `AskUserQuestion`、`swarmlord-band` 插件（hooks 调 haiku/sonnet）和聊天栏 GIF 演出。Pi 没有这些，本仓库用 Pi 原生能力重新实现：扩展 UI 对话框、widget 头像、内联 PNG、markdown transformer、`afplay` 音效。

---

## 能做什么

| | |
|---|---|
| **技能** | `/skill:rage-prompter <prompt>` 或快捷方式 `/rage <prompt>`，把 prompt 改写成高 BPM 暴走 rant，技术细节逐字保留 |
| **设置面板** | `/rage:settings` 交互式修改 send_mode / 强度 / 头像 / 音效 / 脏话等级（替代 Claude Code 的 AskUserQuestion） |
| **首次设置** | 首次会话启动时自动弹 5 个问题，存到 `~/.pi/agent/rage-prompter/settings.json` |
| **SWARMLORD 演出** | 编辑器上方 widget 实时显示表情 + 当前 rant 行；支持终端内联 PNG 头像（Kitty/iTerm2），不支持的终端自动降级成 kaomoji 脸 |
| **标签徽章** | 渲染时把 ```rage 块里的 `[yell]` / `[rage]` 等转成 `📣 YELL` / `🔥 RAGE` 带 emoji 的粗体徽章 |
| **音效** | 可选：`[yell]`/`[hype]` → `yell.wav`，`[rage]`/`[fired]` → `rage.wav`（macOS `afplay` / Linux `paplay`，默认关闭） |
| **三种发送模式** | `rewrite_only`（只重写）/ `confirm`（SEND IT? 确认）/ `auto`（直接执行，默认） |

## 安装

```bash
git clone https://github.com/zrxparley/rage-prompter-pi.git
cd rage-prompter-pi
./install.sh
```

安装脚本会：
- `skill/` → `~/.agents/skills/rage-prompter/`（Pi 的 skill 扫描目录）
- `extension/rage-prompter.ts` → `~/.pi/agent/extensions/rage-prompter.ts`
- `sounds/*.wav` → `~/.pi/agent/rage-prompter/sounds/`

然后在 Pi 里 `/reload`（或开新会话）。首次会话会自动弹设置向导。

## 用法

```
/rage 给 GET /orders 加分页，page 和 limit 查询参数，默认 limit 20 最大 100
```

→ 输出 ```rage 标签脚本（同时 widget 里 SWARMLORD 逐个表情演），auto 模式下紧接着直接执行任务。

```
/rage:settings                 # 交互式面板
/rage:settings intensity max   # 快捷设置
/rage:settings sound on
/rage:settings reset           # 恢复默认（下次启动重新问）
```

等价于 `/skill:rage-prompter <prompt>`（`/rp` 也是 `/rage` 的别名）。

### 设置项

存于 `~/.pi/agent/rage-prompter/settings.json`：

| 键 | 值 | 默认 | 说明 |
|---|---|---|---|
| `send_mode` | `rewrite_only` / `confirm` / `auto` | `auto` | 写完 rant 后是否直接执行 |
| `intensity` | `mild` / `full` / `max` | `full` | 默认狂躁度 |
| `avatar` | `true` / `false` | `true` | 是否显示 SWARMLORD widget |
| `animations` | `true` / `false` | `true` | 保留以兼容上游；Pi 版用于头像显示 |
| `profanity` | `uncensored` / `bleeped` / `clean` | `bleeped` | 脏话等级 |
| `show_original` | `true` / `false` | `false` | 是否在 rant 上方折叠显示原 prompt |
| `sound` | `true` / `false` | `false` | 音效（Pi 版新增） |

## 仓库结构

```
skill/                     # 技能本体（Pi 版 SKILL.md）
  SKILL.md
  settings.default.json
  references/xqc-vocab-guide.md
  assets/swarmlord/        # 7 个表情 PNG（widget 用）
extension/
  rage-prompter.ts         # Pi 扩展
sounds/                    # yell.wav / rage.wav
tests/extension.test.ts    # bun test（16 个用例）
install.sh
```

## 开发

```bash
bun test          # 需要 node_modules 里能解析 @earendil-works/pi-tui
npm run typecheck
```

## 与原版的差异

- **没有播放器页面**：原版 `player/index.html` 依赖浏览器，Pi 版不需要 —— 演出直接发生在终端 widget 里。
- **没有 GIF 动画**：Pi TUI 只支持静态内联图片，所以用 7 张 PNG 表情帧 + 每行 rant 更新。
- **没有 hook 调模型**：原版插件用 haiku/sonnet 单独生成 rant；Pi 版由当前模型直接按 SKILL.md 写，少一次调用。
- **新增**：`/rage` 快捷命令、`/rage:settings` 参数补全、sound 开关。

## 许可与致敬

基于 [barretV/RAGE-PROMPTER](https://github.com/barretV/RAGE-PROMPTER)（MIT）。原作者的 SWARMLORD 美术、风格指南、SKILL.md 文本骨架和音效均来自上游，遵循同一 MIT 许可保留署名。

SWARMLORD 是原作者的原创像素角色，非任何真人肖像；本项目为 parody，与 xQc 及任何公司无关。
