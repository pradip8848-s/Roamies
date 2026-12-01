# Pradip JARVIS — Microsoft Edge Command Bridge (MV3)

Direct, high-speed Manifest V3 browser integration for **Pradip JARVIS**.

## 30-Second Install in Microsoft Edge

1. Open Microsoft Edge and go to `edge://extensions`.
2. Turn on **Developer mode** (toggle on the left sidebar).
3. Click **Load unpacked** and select this folder:
   `C:\Users\pccha\Pradip-JARVIS\extensions\jarvis-edge`
4. Pin the **Pradip JARVIS** icon to the Edge toolbar and click it to open the **Iron Man Edge Sidebar**.
5. Right-click the **Roamies / JARVIS** icon in the bottom-right Windows taskbar tray → click **Copy Edge Bridge Token**.
6. Paste the token into the Edge Sidebar and click **CONNECT TO JARVIS**.

## Instant (~0.1s) Voice Shortcuts

- *"Jarvis, new tab"* / *"close this tab"* / *"reopen closed tab"*
- *"Jarvis, next tab"* / *"previous tab"* / *"switch to YouTube tab"* (or Moodle / Gmail / GitHub)
- *"Jarvis, group my tabs"*
- *"Jarvis, mute this tab"* / *"unmute this tab"* / *"pin this tab"*
- *"Jarvis, scroll down"* / *"scroll up"* / *"scroll to top"* / *"scroll to bottom"*
- *"Jarvis, go back"* / *"refresh this page"*
- *"Jarvis, pause video"* / *"play video"* / *"speed 1.5x"* / *"normal speed"*

## Hardcoded Security & Password Firewall

- **Zero password access:** `input[type="password"]`, OTPs, payment cards, `edge://settings/passwords`, and password managers are permanently blocked inside `safety.js` & `content.js`.
- **High-impact confirmation:** Payment, checkout, transfer, and account deletion buttons require explicit confirmation.
- **Instant kill switch:** Click **PAUSE** in the Edge Sidebar or press **`Esc` twice** on any tab.
