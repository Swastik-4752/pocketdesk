# What is new

## 31 December 2026

### Jarvis is part of the project
- The Jarvis voice assistant is now in `jarvis/`, and PocketDesk finds it there by itself.
- **Jarvis tab:** ask by voice or typing, watch and stop its work, answer its questions, music and lyrics, laptop controls, web, projects, memory and settings.
- **Sleep mode:** Jarvis closes itself after 10 minutes without use and opens again when you ask from the phone or press left Ctrl twice.
- **Lighter:** about 200 MB of real memory while awake (was 395 MB) and none while asleep. "Hey Jarvis" was removed, so nothing listens to the microphone while it waits.

### Live screen
- The laptop as live video with touch, mouse, keyboard and touchpad gestures. Control needs the PIN.
- Voice typing with editing, Point (circle something and ask Jarvis about it), sound, a game pad, and Private mode, which turns the laptop's own screen black.

### Everyday
- **Home** page with status, favourites and routines.
- **Search** over files, chats, projects and actions.
- **Routines** with one tap or at a set time.
- **Today** page and an evening summary.
- **Talk to Claude** with a microphone that keeps listening, and answers read aloud.
- **Photo backup** from the phone.
- **Home screen shortcuts**, light and dark themes, six colours, your own tab order.

### Good to know when updating
- PocketDesk now opens on **Home**. To open on Claude as before, move it to the top under **Laptop → Look**.
- The evening summary is on at 21:00. Change it on the **Today** page.
- The live screen and the Jarvis tab need `npm ci` and `npx install-electron` once in `jarvis/`. Everything else works without it.
- `config.json` needs no change.
