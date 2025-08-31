# SDSL Floating Help + AI Assistant (Chrome Extension - MV3)

A floating in-app widget for School District Sierra Leone (SDSL) portals that expands into a panel with two tabs: Help and AI Assistant. It detects the current route on `*.gov.school.edu.sl` and injects page-aware tips, a GIF/tutorial image, a video embed, and a link to full docs.

- Content is defined in `help-content.json`. Route changes are detected via the History API with a MutationObserver fallback. UI is lightweight, Tailwind-like, and dark-mode friendly.

## Files
- `manifest.json` – Chrome MV3 manifest
- `content.js` – Content script; injects the floating widget, tabs, AI calls, DOM actions, and route detection
- `styles.css` – Encapsulated styles (Shadow DOM) with a Tailwind-like look
- `help-content.json` – Page URL → content mapping (editable)
- `README.md` – This guide

## Load in Chrome (Developer Mode)
1. Open Chrome → go to `chrome://extensions/`.
2. Enable "Developer mode" (top-right).
3. Click "Load unpacked".
4. Select the `extension/` folder:
   - `.../sdsl_chrome/extension/`
5. Open a portal page like `https://nps.gov.school.edu.sl/` and navigate around.
6. Click the floating `?` button (bottom-right) to open the panel. Use the Help and AI tabs.

Note: The content script is configured to run on `https://*.gov.school.edu.sl/*`. Adjust `manifest.json` if you need more domains (e.g., local dev).

## Add or Edit Help Content
Edit `help-content.json`. Keys are URL paths. Values contain the fields used in the sidebar.

Supported fields per entry:
- `title` – Short title
- `tips` – Short instructional text
- `gif` or `image` – URL to an image/GIF placeholder/tutorial
- `video` – YouTube video URL or ID (auto-embeds)
- `docs` – Link to full documentation

Example with two required mappings:
```json
{
  "/students/add": {
    "title": "Add a New Student",
    "tips": "Fill required fields (name, DOB, class). Use the Upload section for student photo. Click Save to create the student profile.",
    "gif": "https://placehold.co/600x320/gif?text=Add+Student",
    "video": "https://www.youtube.com/watch?v=ysz5S6PUM-U",
    "docs": "https://docs.school.edu.sl/sdsl/students#add"
  },
  "/grades/view": {
    "title": "View Grades",
    "tips": "Filter by term and class to narrow results. Click Export to download a CSV or PDF.",
    "image": "https://placehold.co/600x320/png?text=Grades+Overview",
    "video": "https://youtu.be/aqz-KE-bpKQ",
    "docs": "https://docs.school.edu.sl/sdsl/grades#view"
  }
}
```

### Route Normalization (IDs)
The content script normalizes path segments that look like IDs (numbers/UUID-like) to `:id`. This lets one mapping cover multiple records. For example:

- Browser URL: `/students/12345/profile` → Normalized to `/students/:id/profile`
- Add this key in `help-content.json`:
```json
{
  "/students/:id/profile": {
    "title": "Student Profile",
    "tips": "Review attendance, grades, and update guardians from here.",
    "docs": "https://docs.school.edu.sl/sdsl/students#profile"
  }
}
```

## Customize UI
- Styles live in `styles.css` and are isolated inside a Shadow DOM to avoid conflicts with your app.
- Colors roughly match Tailwind defaults (blue-600, slate tones). Adjust as needed.

## Domain & Permissions
- Default scope is `https://*.gov.school.edu.sl/*`. If your staging or dev uses another host (e.g., `http://localhost:3000`), update `content_scripts[0].matches` and `web_accessible_resources[0].matches` in `manifest.json`, then click Reload on `chrome://extensions/`.
- The manifest includes a placeholder AI host permission `https://api.sdsl-assistant.example/*`. Replace with your real API host.

## Connect the AI API
1. Pick an API endpoint (e.g., your server that proxies to OpenAI/Anthropic). Expect a POST with JSON:
```json
{
  "prompt": "Create a grade 7 assignment due Friday",
  "url": "https://nps.gov.school.edu.sl/assignments/create",
  "path": "/assignments/create"
}
```
2. Respond with JSON like:
```json
{
  "text": "I created a draft assignment for Grade 7 due this Friday. Please review the title and description.",
  "actions": [
    { "type": "fill", "selector": "#title", "value": "Grade 7 Homework - Fractions" },
    { "type": "fill", "selector": "#due_date", "value": "2025-08-22" },
    { "type": "fill", "selector": "#description", "value": "Solve problems 1-10 on fractions." },
    { "type": "click", "selector": "button[type=submit]" }
  ]
}
```
3. Update the placeholder endpoint in `content.js`:
```js
const AI_ENDPOINT = "https://your.api.host/assist";
```
4. In `manifest.json`, replace `https://api.sdsl-assistant.example/*` under `host_permissions` with your host (e.g., `https://your.api.host/*`). Reload the extension.

Notes:
- DOM actions are limited to safe operations: `fill` (sets value + dispatches input/change) and `click`.
- Selectors must match visible elements in your app.
- Handle auth/CORS on your API. For OpenAI/Anthropic, keep keys server-side.

## Troubleshooting
- If the sidebar doesn’t appear:
  - Ensure the URL matches the configured domain pattern.
  - Check that the current path exists in `help-content.json` (open the `?` panel to see the detected path).
  - Open DevTools → Console to see any `SDSL Help` warnings.
- After changing files, click "Reload" on the extension card.

## Roadmap (Future)
- Fetch help content from an API endpoint instead of local JSON.
- User feedback (thumbs up/down) to improve help quality.
- Per-page onboarding checklists and multi-step automation.
