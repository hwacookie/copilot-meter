# Copilot Meter 💸

A minimalist VS Code extension that monitors your **GitHub Copilot expenses** in real-time directly in the status bar.

## Features ✨

## Three-Level Cost Tracking

- 📊 **Hourly (H)**: Track costs from the last 60 minutes
- 📅 **Daily (T)**: Monitor spending since 6:00 AM (business day start)
- 📆 **Monthly (M)**: View total monthly expenditure

## Smart Business Day Logic

- Automatically resets daily baseline at 6:00 AM
- Work done at 3:00 AM still counts toward the previous business day. Yes, I like working nightshifts.
- Persistent tracking across VS Code sessions

## Flexible & Customizable

- Choose which metrics to display (H, T, M)
- Compact format: `H: 2.45 | T: 15.30 | M: 127.85`
- Configure via VS Code settings

## Multi-Instance Support

- Works seamlessly with multiple VS Code windows
- File locking prevents data corruption
- Context merging tracks all active projects
- Smart caching reduces API calls (9.5 min freshness window)

## Historical Data

- Automatic data logging for tracking trends
- **Cost Report Webview**: Visual breakdown of monthly costs and project attribution
- Export to JSON for analysis
- Manual refresh on demand
- Git branch tracking for better context awareness

---

## ⚙️ Setup

To allow the extension to read your billing data, you need a **GitHub Personal Access Token (Classic)**.

### Step 1: Create Token

1. Open the GitHub Developer Settings:
   **[https://github.com/settings/tokens/new](https://github.com/settings/tokens/new)**
2. If asked, select **"Generate new token (classic)"**. (Important: "Fine-grained" tokens do not currently support private billing access!)
3. Fill out the form:
   - **Note:** Give the token a name, e.g., `Copilot Meter`
   - **Expiration:** Choose an expiration date (e.g., *No expiration* or *90 days*, depending on your security preference)
   - **Select scopes:** Find the **`user`** category and check the box (Update all user data)
   - *Context:* Billing information is considered sensitive user data, so this specific scope is required. Unfortunately, we need the *full* `user` scope – `read:user` seems logical but doesn't work. Blame GitHub.

   ![Token Generation Screenshot](TokenGenerationScreenshot.png)

4. Click **Generate token** at the bottom
5. ⚠️ **Copy the token immediately!** You will not be able to see it again. It usually starts with `ghp_...`

### Step 2: Configure VS Code

1. Open VS Code and go to Settings (`Cmd + ,` or `Ctrl + ,`)
2. Search for **Copilot Meter**
3. Enter your details:
   - **Github Token:** Paste the token you just copied (`ghp_...`)
   - **Username:** Your GitHub username (e.g., `hwacookie`)

### Step 3: Customize Display (Optional)

Configure which metrics to show:

- **Show Hourly:** Display hourly cost (H)
- **Show Daily:** Display daily cost since 6:00 (T)
- **Show Monthly:** Display monthly total (M)

### Step 4: Done

After a few seconds, an indicator should appear in the status bar at the bottom right:

```
$(graph) H: 2.45 | T: 15.30 | M: 127.85
```

*(If not: Click the status bar item and select "Refresh")*

---

## 📖 Usage

### Status Bar Display

The extension shows your costs in a compact format:

- **H**: Cost from the last hour
- **T**: Cost since 6:00 AM today
- **M**: Total cost this month

### Quick Actions

Click on the status bar item to:

- **$(graph) Show Cost Report**: Open a detailed webview with monthly history and project breakdown
- **$(refresh) Refresh**: Manually refresh data from GitHub API
- **$(cloud-download) Export data.json**: Export historical cost data

### Cost Report Webview

The extension includes a visual report that shows:

**Monthly History Table**

- Last 12 months of total costs
- Trend indicators (↑ increase, ↓ decrease, → stable)
- Easy comparison of month-over-month spending

**Current Month Breakdown**

- Hierarchical view: Project → Branch → Cost
- See exactly which project and branch contributed to costs
- Costs are attributed based on active VS Code contexts at the time
- Sorted by highest cost first

To open the report:

1. Click the status bar item
2. Select "$(graph) Show Cost Report"
3. Or use Command Palette: `Copilot Meter: Show Cost Report`

### Automatic Updates

The extension polls GitHub API every 10 minutes to update your costs automatically. When multiple VS Code instances are running, they coordinate using file locking and share cached data to minimize API calls.

**Hover over the status bar** to see:

- Last update timestamp
- Business day start time
- Active contexts (workspace name + Git branch for all running instances)

---

## ❓ FAQ

**Why does "Today" (T) show 0.00?**
The daily calculation starts at 6:00 AM each day. When the extension first runs on a new business day, it sets the current cost as the baseline. The value will increase as you use Copilot throughout the day.

**Why does "Hourly" (H) show 0.00?**
The hourly metric requires at least 60 minutes of historical data. After the extension has been running for an hour, it will start showing the cost difference compared to one hour ago.

**The display shows "H: -- | T: -- | M: --"?**
This indicates a configuration or connection issue:

- Check if you copied the token correctly
- Verify your username is correct
- Ensure the token has the **`user`** scope selected
- Check your internet connection

A notification will guide you to the settings if credentials are missing.

**Can I hide some metrics?**
Yes! Go to Settings and disable:

- `copilot-meter.showHourly` to hide H
- `copilot-meter.showDaily` to hide T
- `copilot-meter.showMonthly` to hide M

**Can I run multiple VS Code windows simultaneously?**
Yes! The extension is designed to handle multiple instances safely:

- File locking prevents data corruption
- Cached data is shared between instances (9.5 min freshness)
- Each instance registers its workspace and Git branch
- Only one instance fetches from GitHub API (the one that gets the lock first)
- All instances see the same cost data

**Why does the tooltip show multiple projects?**
If you have multiple VS Code windows open, the tooltip displays all active workspaces that have fetched cost data recently. This helps you see which projects are currently tracking Copilot usage.

**How are costs attributed to projects in the report?**
The extension calculates the cost delta between consecutive data points and splits it evenly among all active VS Code instances (contexts) at that time. If you had two projects open when costs increased by $2.00, each project is attributed $1.00. This provides a fair approximation of which projects consumed Copilot resources.

**The report shows "Unknown" as a project - what does that mean?**
This occurs when historical data points don't have any associated contexts (typically older data before the multi-instance feature was added, or data points where no VS Code instances were actively tracked).

---

## 🔒 Privacy & Security

- Your GitHub token is stored locally in VS Code settings
- No data is sent to third parties
- All API calls go directly to GitHub's official API
- Historical data is stored locally in your workspace
- File locking ensures safe concurrent access across multiple VS Code instances
- Git branch information is detected locally (no external calls)

---

## 🐛 Known Issues

- API updates may have a delay of up to 10 minutes (polling interval)
- Hourly tracking requires at least 60 minutes of collected data
- GitHub API rate limits apply (typically not an issue for personal use)
- File lock may occasionally become stale if VS Code crashes (auto-cleaned after 30 seconds)
- Git branch detection requires the built-in Git extension to be enabled

---

## � Author

**Hauke Walden**
- GitHub: [@hwacookie](https://github.com/hwacookie)
- Repository: [hwacookie/copilot-meter](https://github.com/hwacookie/copilot-meter)

---

## 📝 License

[MIT](LICENSE) - Copyright (c) 2026 Hauke Walden

---

**Enjoy monitoring your Copilot costs!** 🚀
