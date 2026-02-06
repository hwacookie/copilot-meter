# Change Log

All notable changes to the "Copilot Meter" extension will be documented in this file.

## [0.0.1] - 2026-02-06

### Initial Release

#### Features

- **Three-Level Cost Tracking**: Hourly (H), Daily (T), and Monthly (M) metrics
- **Smart Business Day Logic**: 6:00 AM baseline reset with persistent tracking
- **Multi-Instance Support**: File locking and context merging for concurrent VS Code windows
- **Visual Cost Report**: Webview with monthly history and project/branch breakdown
- **Git Branch Detection**: Automatic tracking of active branches
- **Historical Data Export**: JSON export functionality
- **Configurable Display**: Toggle individual metrics on/off
- **Smart Caching**: 9.5-minute freshness window to minimize API calls

#### Technical

- GitHub API integration with proper authentication
- File locking mechanism for concurrent access safety
- Automatic data format migration
- Context merging across multiple instances
- Real-time status bar updates every 10 minutes
