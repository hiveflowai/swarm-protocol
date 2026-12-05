# Moving the screen of Investal

The `ui_*` tools act on the screen the person has open (the one used last, or `device`). If the app is not open you get `no_screen`: ask them to open it.

| Verb | Use |
|---|---|
| `ui_state` | what is on screen: section, panels, controls with ids |
| `ui_open` | open a section (inicio, mercados, grafica, noticias, polymarket, simulador, algoritmos, coach, aprender, cerebro, ajustes) |
| `ui_set` | type or choose a value in a control (id from ui_state) |
| `ui_click` | press a button; delicate ones ask the person first |
| `ui_scroll` | top, bottom or a control |
| `ui_highlight` | point something out with a short text |
| `ui_notify` | a short message on screen |

Rules: call `ui_state` before `ui_set`/`ui_click`; passwords, keys and the permission card can never be touched; an agent connected from outside needs the person's permission (`ui_remote`) the first time.

Extra verbs of this app: chart.
