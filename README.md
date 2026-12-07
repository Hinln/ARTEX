# ARTEX

AI Autonomous Penetration Testing System (Go Backend + Next.js Frontend)

---

## Screenshot Preview

> For full interactive features, see the [Online Demo](https://artex-demo.vercel.app/).

| Dashboard (Overview / Token Usage / Activity Stream) | Task List |
| :---: | :---: |
| ![Dashboard](screenshots/dashboard.png) | ![Tasks](screenshots/tasks.png) |

| Task · Execution Process (Sessions / Tool Calls) | Exploration Graph |
| :---: | :---: |
| ![Execution Process](screenshots/sessions.png) | ![Exploration Graph](screenshots/graph.png) |

| Findings | Assets |
| :---: | :---: |
| ![Findings](screenshots/findings.png) | ![Assets](screenshots/assets.png) |

| Asset Coverage Map (Force-Directed Layout · Tested Highlighted · Node Expand/Collapse) |
| :---: |
| ![Asset Coverage Map](screenshots/assets_test.png) |

| Traffic Recording | Human-in-the-Loop Chat |
| :---: | :---: |
| ![Traffic](screenshots/traffic.png) | ![Chat](screenshots/chat.png) |

| Agent Management | LLM Configuration |
| :---: | :---: |
| ![Agent](screenshots/agents.png) | ![LLM](screenshots/llm.png) |

| Intercept Approval | Backend Logs |
| :---: | :---: |
| ![Intercept](screenshots/intercept.png) | ![Logs](screenshots/logs.png) |

---

## Approval Record Details

Global "Approval Records," in-task "Intercept Approval," and approval cards inside chats all support expanding to view details. The display structure references [AegisHook's approval detail component](https://github.com/RuoJi6/AegisHook/blob/main/web/src/components/CallDetail.vue), following ARTEX's components and theme.

---

## Asset Sync (ScopeSentry)

Supports syncing asset data directly from [ScopeSentry](https://github.com/Autumn-27/ScopeSentry) to avoid duplicate collection:

- Enter the ScopeSentry address and API Key on the **Asset Sync** page to connect the data source;
- Select target objectives and asset types (domains / subdomains / IPs / ports / sites / endpoints…) by **project** or **task** dimension;
- One-click import and merge according to company asset scope, feeding directly into ARTEX's asset graph for agent exploration.

---

## Installation

> Requires **PostgreSQL** database; exploration requires configuring an **LLM** (`ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, which can also be configured in the UI).
