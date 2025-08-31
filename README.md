# SDSL Chrome Extension

Chrome extension for School District Sierra Leone (SDSL) providing contextual help and AI assistance on school portal pages.

## Features

- **Contextual Help Widget**: Floating help sidebar with route-specific guidance
- **AI Assistant**: Integrated AI chat for school portal assistance
- **School Connection**: Connect to specific school subdomains (*.gov.school.edu.sl)
- **Login Integration**: Google OAuth integration with dashboard access
- **Extension Sync**: Token synchronization between web dashboard and extension

## Structure

```
extension/
├── manifest.json          # Extension manifest (MV3)
├── background.js          # Service worker for message handling
├── content.js            # Content script for school domains
├── dev_capture.js        # Development token capture for localhost
├── popup.html/js         # Extension popup UI
├── options.html/js       # Extension options page
└── ai/                   # Dashboard and AI components
    ├── app.js            # Auth and API utilities
    ├── config.js         # Configuration
    ├── dashboard.html/js # User dashboard
    ├── login.html/js     # Login page
    ├── support.js        # Support chat
    └── styles.css        # Shared styles
```

## Development

1. Load extension in Chrome: chrome://extensions → Developer mode → Load unpacked
2. Point to the `extension/` directory
3. For localhost testing, run dashboard at `http://localhost:8000`

## Configuration

Update `extension/ai/config.js`:
- `GOOGLE_CLIENT_ID`: Google OAuth client ID
- `GAS_BASE`: Google Apps Script backend URL
- `LOGIN_PATH`: Login page URL for development

## School Connection Flow

1. User logs in via Google OAuth on dashboard
2. Token is saved to localStorage and synced to extension storage
3. Extension popup reflects connected state
4. AI features become available on school portal pages

## Current Status

- ✅ Login flow implemented
- ✅ Dashboard UI complete
- ✅ Extension popup functional
- 🔄 Token sync between dashboard and extension (in progress)
- ⏳ AI features integration pending token sync resolution
