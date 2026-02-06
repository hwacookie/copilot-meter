# Developer Documentation: Copilot Meter

## Project Overview

**Copilot Meter** is a VS Code extension that monitors GitHub Copilot spending in real-time, displaying cost metrics directly in the status bar.

**Core Capabilities:**

- Three-level cost tracking (Hourly, Daily, Monthly)
- Smart business day logic with 6:00 AM baseline reset
- Configurable metric display
- Historical data persistence and export
- Intelligent error handling with user guidance
- **Multi-instance concurrency support with file locking**
- **Context merging across multiple VS Code windows**
- **Git branch detection for better tracking**
- **Smart caching with 9.5-minute freshness window**
- **Visual cost report with monthly history and project breakdown**

## Architecture

### Tech Stack

- **Runtime:** VS Code Extension API (TypeScript)
- **Build System:** esbuild with watch mode for development
- **HTTP Client:** Native Fetch API (Node.js 18+)
- **Storage:** VS Code GlobalState (user settings) + local JSON file (historical data)

### Project Structure

```
copilot-meter/
├── src/
│   ├── extension.ts          # Main extension logic
│   └── report.ts             # Cost report webview provider
├── dist/                      # Compiled output (esbuild)
├── data.json                  # Historical cost data (generated at runtime)
├── package.json               # Extension manifest and configuration
└── README.md                  # User documentation
```

## Implemented Features

### 1. Multi-Level Cost Tracking

The extension tracks costs at three granularity levels:

**Hourly (H):** Cost incurred in the last 60 minutes

- Calculated by comparing current cost with value from 60 minutes ago
- Requires at least 60 minutes of collected data
- Uses historical data from `data.json`

**Daily (T):** Cost since 6:00 AM (Business Day)

- Business day starts at 6:00 AM (configurable threshold)
- Work done at 3:00 AM counts toward previous business day
- Baseline stored in `context.globalState`

**Monthly (M):** Total cost for current billing month

- Direct value from GitHub API
- Represents `grossAmount` from Copilot usage items

### 2. GitHub API Integration

**Endpoint:** `GET https://api.github.com/users/{username}/settings/billing/usage`

**Authentication:**

- Header: `Authorization: Bearer {token}`
- API Version: `X-GitHub-Api-Version: 2022-11-28`
- Required Scope: `user` (full user scope, not just `read:user`)

**Response Parsing:**

```typescript
{
  "usageItems": [
    {
      "date": "2026-01-04T20:30:48Z",
      "product": "copilot",
      "sku": "Copilot Premium Request",
      "quantity": 741,
      "unitType": "Requests",
      "pricePerUnit": 0.04,
      "grossAmount": 29.64,
      "discountAmount": 11.92,
      "netAmount": 17.72,
      "repositoryName": ""
    },
    // ... other products (git_lfs, actions, etc.)
  ]
}
```

The extension filters for `product === 'copilot'` and uses the latest entry's `grossAmount`.

### 3. Business Day Logic

**Date Calculation:**

```typescript
function getBusinessDateString(date: Date = new Date()): string {
  const adjusted = new Date(date.getTime() - 6 * 60 * 60 * 1000);
  const year = adjusted.getFullYear();
  const month = String(adjusted.getMonth() + 1).padStart(2, '0');
  const day = String(adjusted.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
```

**State Management:**

- `copilotMeter.dailyBaseline` (number): Monthly total at 6:00 AM
- `copilotMeter.lastDate` (string): Current business day (YYYY-MM-DD)

**Reset Logic:**

- When current business date ≠ last business date:
  - Update `dailyBaseline` to current `grossAmount`
  - Store new business date
  - Daily cost resets to 0.00

### 4. Historical Data Storage

**File:** `data.json` (workspace root)

**New Structure (v2 with concurrency support):**

```json
{
  "meta": {
    "lastFetch": "2026-02-06T14:23:45Z"
  },
  "history": [
    {
      "timestamp": "2026-02-06T10:30:00Z",
      "grossAmount": 127.85,
      "contexts": [
        {
          "project": "copilot-meter",
          "branch": "main",
          "lastSeen": "2026-02-06T10:30:00Z"
        },
        {
          "project": "my-other-project",
          "branch": "feature/new-api",
          "lastSeen": "2026-02-06T10:29:58Z"
        }
      ]
    }
    // ... more entries every 10 minutes
  ]
}
```

**Old Structure (v1, auto-migrated):**

```json
[
  {
    "timestamp": "2026-02-06T10:30:00Z",
    "grossAmount": 127.85
  }
  // ... more entries
]
```

**Features:**

- Automatic migration from v1 to v2 format
- `meta.lastFetch` tracks when API was last called
- Each usage entry contains `contexts[]` array with all active VS Code instances
- Context includes project name, Git branch, and last seen timestamp
- Duplicate detection (prevents redundant entries)
- Used for hourly cost calculation
- Persistent across VS Code sessions
- Exportable via status bar menu

### 5. Concurrency & File Locking

**Problem:** When multiple VS Code windows run simultaneously, they could:

- Corrupt `data.json` by writing concurrently
- Make duplicate API calls (wasting rate limits)
- Overwrite each other's data

**Solution:** File Locking + Context Merging + Smart Caching

#### File Locking Mechanism

**Lock File:** `data.json.lock` (sibling to `data.json`)

**Lock Acquisition:**

```typescript
async function acquireLock(): Promise<boolean> {
  // 10 retries with 500ms delay
  // Stale lock detection: Remove locks older than 30 seconds
  // Write lock file with timestamp and PID
  // Returns true if lock acquired, false otherwise
}
```

**Lock Release:**

```typescript
function releaseLock(): void {
  // Delete lock file
  // Called in finally block to ensure cleanup
}
```

**Stale Lock Handling:**

- Lock files older than 30 seconds are considered stale
- Automatically removed if VS Code crashes or extension fails
- Prevents permanent lock situations

#### Jitter for Lock Contention

To prevent multiple instances from competing for the lock simultaneously:

```typescript
const jitter = Math.floor(Math.random() * MAX_JITTER_MS); // 0-5000ms
await new Promise(resolve => setTimeout(resolve, jitter));
```

Each instance waits a random delay before attempting lock acquisition.

#### Context Merging

**Context Detection:**

```typescript
async function getProjectContext(): Promise<ContextInfo> {
  const workspaceName = vscode.workspace.workspaceFolders?.[0]?.name ?? 'unknown';
  const gitExtension = vscode.extensions.getExtension('vscode.git')?.exports;
  const branchName = gitExtension?.getAPI(1)?.repositories?.[0]?.state?.HEAD?.name;
  
  return {
    project: workspaceName,
    branch: branchName,
    lastSeen: new Date().toISOString()
  };
}
```

**Merging Logic:**

- Each VS Code instance registers its context (workspace + branch)
- When data is fresh (<9.5 min), only context is merged (no API call)
- When data is stale (≥9.5 min), API is called and context is added
- Contexts are updated or appended to the latest usage entry

#### Freshness Threshold

**Threshold:** 9.5 minutes (FRESHNESS_THRESHOLD_MS = 9.5 *60* 1000)

**Logic:**

```typescript
const lastFetchTime = store.meta.lastFetch ? new Date(store.meta.lastFetch).getTime() : 0;
const dataAge = Date.now() - lastFetchTime;
const isFresh = dataAge < FRESHNESS_THRESHOLD_MS;

if (isFresh) {
  // Use cached data, just merge context
} else {
  // Fetch from GitHub API
}
```

**Benefits:**

- Reduces API calls from multiple instances
- Stays within GitHub rate limits
- Data is recent enough for accurate tracking (10 min polling - 0.5 min buffer)

#### Update Cycle with Concurrency

**New Flow:**

1. **Jitter Delay:** Wait 0-5 seconds (random)
2. **Acquire Lock:** Try to get `data.json.lock` (10 retries, 500ms delay)
3. **Load Data Store:** Read `data.json`, auto-migrate if old format
4. **Detect Context:** Get workspace name and Git branch
5. **Check Freshness:** Compare `meta.lastFetch` with current time
6. **Branch Based on Freshness:**
   - **Fresh (<9.5 min):** Merge context only, skip API call
   - **Stale (≥9.5 min):** Fetch from API, update `meta.lastFetch`, merge context
7. **Calculate Metrics:** Hourly, daily, monthly costs
8. **Update UI:** Status bar text and tooltip with all active contexts
9. **Release Lock:** Delete `data.json.lock` in finally block

### 6. Hourly Cost Calculation

```typescript
function calculateHourlyAmountNew(currentAmount: number, store: DataStore): number {
  // 1. Load historical data from store.history
  // 2. Find entry closest to 60 minutes ago
  // 3. Calculate: current - baseline
  // 4. Return max(0, difference)
}
```

**Algorithm:**

1. Read `store.history`
2. Calculate timestamp for 1 hour ago
3. Iterate through entries to find baseline (most recent entry ≤ 1 hour ago)
4. Return difference (clamped to 0 if negative)

### 7. Configuration Options

**Required Settings:**

```json
{
  "copilot-meter.githubToken": "ghp_...",
  "copilot-meter.username": "your-username"
}
```

**Optional Display Settings:**

```json
{
  "copilot-meter.showHourly": true,   // Show H metric
  "copilot-meter.showDaily": true,    // Show T metric
  "copilot-meter.showMonthly": true   // Show M metric
}
```

### 8. Status Bar UI

**Format:** `$(graph) H: 2.45 | T: 15.30 | M: 127.85`

**Dynamic Display:**

- Only shows enabled metrics (based on settings)
- Empty display shows: `--`
- Click action opens quick pick menu

**Quick Pick Menu:**

- "Refresh" → Triggers immediate API fetch
- "Export data.json" → Save historical data to file

**Tooltip (Updated with Contexts):**

```
Last updated: 14:23:45
Business day started at: 2026-02-06 06:00
H=Hourly, T=Today, M=Month

Active contexts: copilot-meter (main), my-other-project (feature/new-api)
```

The tooltip now displays all active VS Code instances with their workspace names and Git branches.

### 9. Error Handling

**Configuration Errors:**

- Status bar shows: `H: -- | T: -- | M: --`
- Toast notification with specific message:
  - "GitHub Token is missing"
  - "GitHub Username is missing"
  - "GitHub Token and Username are missing"
- Button: "Open Settings" → Opens Copilot Meter settings

**Network Errors:**

- Temporary status message (5 seconds): "⚠️ Copilot Meter: Unable to connect to GitHub"
- Logged to console with error details
- Status bar remains unchanged (shows last valid data)

**Lock Acquisition Failures:**

- Logged to console: "Could not acquire lock, skipping this cycle"
- Extension continues normally in next cycle
- No user notification (transparent retry)

### 10. Polling & Updates

**Interval:** 10 minutes (600,000 ms)

**Update Cycle (with Concurrency):**

1. Random jitter delay (0-5 seconds)
2. Attempt to acquire lock (10 retries)
3. Load data store and check freshness
4. **If data is fresh (<9.5 min):**
   - Skip API call
   - Merge current context
   - Update UI
5. **If data is stale (≥9.5 min):**
   - Fetch from GitHub API
   - Filter for Copilot products
   - Extract latest `grossAmount`
   - Update `meta.lastFetch`
   - Save to `data.json` (with merged context)
   - Update daily baseline (if new business day)
   - Calculate hourly amount
   - Update status bar
6. Release lock (in finally block)

**Benefits of Freshness Window:**

- Multiple instances share cached data
- Reduces API calls by up to N-1 (where N = number of instances)
- Stays within GitHub rate limits
- All instances show consistent data

**Deactivation:**

- Clears interval on extension deactivation
- Releases any held locks
- Prevents memory leaks

## 11. Cost Report & Visualization

**File:** `src/report.ts`

The extension includes a Webview-based cost analysis report that visualizes spending over time and attributes costs to specific projects and branches.

### Report Features

**1. Monthly History Table**

- Displays last 12 months of total costs
- Shows trend indicators:
  - ↑ (red): >5% increase compared to previous month
  - ↓ (green): >5% decrease compared to previous month
  - → (neutral): ±5% change
- Sorted descending (most recent first)

**2. Current Month Breakdown**

- Hierarchical view: Project → Branch → Cost
- Costs attributed based on active contexts
- Sorted by cost (highest first)
- Visual indicators: 📂 for projects, ⌛ for branches

### Cost Attribution Algorithm

The core challenge: `data.json` contains cumulative `grossAmount` values, but we need to determine which project/branch caused each cost increase.

**Algorithm:**

```typescript
1. Load and sort history by timestamp (ascending)
2. Initialize: Map<Month, Map<Project, Map<Branch, Cost>>>
3. For each entry i (starting from index 1):
   a. Calculate delta: current.grossAmount - previous.grossAmount
   b. Handle billing cycle reset: if delta < 0, use current.grossAmount
   c. Get contexts from current entry
   d. If no contexts: attribute to "Unknown"
   e. If N contexts: split delta evenly (deltaCost / N)
   f. Add cost to month → project → branch aggregation
4. Return aggregated data
```

**Key Logic Points:**

**Delta Calculation:**

```typescript
let deltaCost = current.grossAmount - previous.grossAmount;

// Billing cycle reset detection
if (deltaCost < 0) {
  deltaCost = current.grossAmount;
}
```

**Context Attribution:**

```typescript
const contexts = current.contexts && current.contexts.length > 0 
  ? current.contexts 
  : [{ project: 'Unknown', branch: undefined, lastSeen: current.timestamp }];

const costPerContext = deltaCost / contexts.length;
```

**Aggregation:**

```typescript
for (const ctx of contexts) {
  const projectName = ctx.project || 'Unknown';
  const branchName = ctx.branch || 'main';
  
  // Add to month.projects.project.branches.branch
  projectData.cost += costPerContext;
  projectData.branches.set(branchName, existingBranchCost + costPerContext);
}
```

### Webview UI

**HTML Structure:**

- Native VS Code theme integration using CSS variables
- No external frameworks (vanilla HTML/CSS)
- Responsive layout
- Two main sections: Monthly History + Current Month Breakdown

**CSS Theme Variables Used:**

```css
var(--vscode-editor-foreground)
var(--vscode-editor-background)
var(--vscode-list-hoverBackground)
var(--vscode-panel-border)
var(--vscode-charts-green)
var(--vscode-charts-red)
var(--vscode-descriptionForeground)
```

**Trend Calculation:**

```typescript
const change = ((currentCost - previousCost) / previousCost) * 100;

if (change > 5) return "↑ X%";      // Increase
if (change < -5) return "↓ X%";     // Decrease
return "→";                          // Stable
```

### Command Integration

**Command ID:** `copilot-meter.showReport`
**Title:** "Copilot Meter: Show Cost Report"

**Access Points:**

1. Status bar quick pick menu (first option)
2. Command Palette
3. Direct command invocation

**Implementation:**

```typescript
const reportCommand = vscode.commands.registerCommand('copilot-meter.showReport', () => {
  const store = loadDataStore();
  CostReportProvider.show(context, store);
});
```

### Edge Cases

**1. Empty History:**

- Monthly table shows "No data available yet"
- Breakdown shows "No data for current month"

**2. Missing Contexts:**

- Attributed to "Unknown" project
- Branch defaults to "main"

**3. Billing Cycle Reset:**

- Detected when `deltaCost < 0`
- Uses `current.grossAmount` as the new starting point

**4. First Data Point:**

- Cannot calculate delta (no previous entry)
- Iteration starts at index 1, not 0

## Data Migration

### From v1 to v2 Format

**Automatic Migration Process:**

When `loadDataStore()` encounters the old format, it automatically converts it:

**Detection:**

```typescript
if (Array.isArray(parsed)) {
  // Old format detected
}
```

**Conversion:**

```typescript
const migratedHistory: UsageItem[] = parsed.map((entry: any) => ({
  timestamp: entry.timestamp,
  grossAmount: entry.grossAmount,
  contexts: []  // Empty contexts array for historical data
}));

const migrated: DataStore = {
  meta: { lastFetch: '' },  // Force fresh fetch on first run
  history: migratedHistory
};

saveDataStore(migrated);
```

**Migration Characteristics:**

- One-time process (runs once per workspace)
- Preserves all historical cost data
- Initializes empty contexts array for old entries
- Forces API fetch on first run after migration (empty `lastFetch`)
- Logged to console: "Migrating old data format to new structure"
- No user intervention required

## TypeScript Interfaces

### Data Structures for Concurrency

```typescript
interface ContextInfo {
  project: string;        // Workspace name
  branch?: string;        // Git branch (optional)
  lastSeen: string;       // ISO timestamp
}

interface UsageItem {
  timestamp: string;      // ISO timestamp
  grossAmount: number;    // Total cost in USD
  contexts: ContextInfo[]; // All active VS Code instances
}

interface DataStore {
  meta: {
    lastFetch: string;    // ISO timestamp of last API call
  };
  history: UsageItem[];   // Chronological cost history
}
```

### Constants

```typescript
const DAILY_BASELINE_KEY = 'copilotMeter.dailyBaseline';
const LAST_DATE_KEY = 'copilotMeter.lastDate';
const TEN_MINUTES_MS = 10 * 60 * 1000;
const FRESHNESS_THRESHOLD_MS = 9.5 * 60 * 1000; // 9.5 minutes
const LOCK_STALE_MS = 30 * 1000;                // 30 seconds
const MAX_JITTER_MS = 5000;                     // 5 seconds
```

## Configuration Schema

**`package.json` Contributions:**

```json
{
  "contributes": {
    "commands": [
      {
        "command": "copilot-meter.refresh",
        "title": "Copilot Meter: Refresh"
      },
      {
        "command": "copilot-meter.showReport",
        "title": "Copilot Meter: Show Cost Report"
      }
    ],
    "configuration": {
      "title": "Copilot Meter",
      "properties": {
        "copilot-meter.githubToken": {
          "type": "string",
          "default": "",
          "description": "GitHub Personal Access Token (Classic) with 'user' scope"
        },
        "copilot-meter.username": {
          "type": "string",
          "default": "",
          "description": "Your GitHub Username"
        },
        "copilot-meter.showHourly": {
          "type": "boolean",
          "default": true,
          "description": "Show hourly cost (H)"
        },
        "copilot-meter.showDaily": {
          "type": "boolean",
          "default": true,
          "description": "Show daily cost since 6:00 (T)"
        },
        "copilot-meter.showMonthly": {
          "type": "boolean",
          "default": true,
          "description": "Show monthly total cost (M)"
        }
      }
    }
  }
}
```

## Key Implementation Details

### Helper Functions

**Path Management:**

```typescript
function getDbPath(): string {
  return path.join(__dirname, '..', 'data.json');
}

function getLockPath(): string {
  return path.join(__dirname, '..', 'data.json.lock');
}
```

**Data Store Management:**

```typescript
function loadDataStore(): DataStore {
  // Load data.json
  // Auto-migrate from v1 (Array) to v2 (DataStore) format
  // Return empty store if file doesn't exist
}

function saveDataStore(store: DataStore): void {
  // Write DataStore to data.json with pretty formatting
}
```

**Concurrency Primitives:**

```typescript
async function acquireLock(): Promise<boolean> {
  // Try to acquire data.json.lock
  // Check for stale locks (>30s)
  // Retry up to 10 times with 500ms delay
}

function releaseLock(): void {
  // Delete data.json.lock
  // Safe to call even if lock doesn't exist
}
```

**Context Detection:**

```typescript
async function getProjectContext(): Promise<ContextInfo> {
  // Get workspace name from VS Code API
  // Detect Git branch via built-in Git extension
  // Return context with current timestamp
}
```

### Type Safety

The extension uses TypeScript with `any` typing for API responses to handle GitHub's dynamic response structure:

```typescript
const data: any = await response.json();
if (data && data.usageItems && Array.isArray(data.usageItems)) {
  // Process items
}
```

### Currency Formatting

```typescript
function formatCurrency(value: number): string {
  return value.toFixed(2);  // No currency symbol, just decimal
}
```

**Rationale:** Currency-free display for international users (GitHub bills in USD but users may prefer to interpret costs in their local currency).

### Duplicate Prevention

```typescript
const lastEntry = arr[arr.length - 1];
const isDuplicate = lastEntry && 
                   lastEntry.timestamp === latestTimestamp && 
                   lastEntry.grossAmount === grossAmount;

if (!isDuplicate) {
  arr.push({ timestamp: latestTimestamp, grossAmount });
}
```

Prevents multiple identical entries during rapid refreshes.

### Logging Strategy

- **Removed:** Debug logs (`console.log`, verbose `outputChannel` messages)
- **Retained:** Error logs (`console.error`) and warnings (`console.warn`)
- **Rationale:** Reduces noise, keeps critical errors visible

## Development Workflow

### Build & Watch

```bash
npm run watch          # Starts both esbuild and tsc watchers
npm run compile        # One-time compilation
npm run check-types    # Type checking only
```

### Testing

1. Press `F5` in VS Code to launch Extension Development Host
2. Configure token and username in Settings
3. Check status bar for metrics
4. Monitor console for errors (Help → Toggle Developer Tools)
5. After changes: Reload window (`Cmd+R` or `Ctrl+R`)

### Debugging

- Set breakpoints in `src/extension.ts`
- Use Debug Console to inspect variables
- Check `data.json` for historical data integrity
- Use "Output" channel "Copilot Meter" for runtime logs (if errors occur)

## Known Limitations

1. **API Delay:** GitHub API may have up to 10-minute delays
2. **Hourly Tracking:** Requires 60 minutes of runtime data
3. **Token Scope:** Requires full `user` scope (not just `read:user`)
4. **Business Day:** Fixed 6:00 AM threshold (not configurable)
5. **Currency:** No currency symbol display (shows raw decimal values)
6. **Lock Contention:** If >10 instances compete for lock, some may skip cycles
7. **Git Requirement:** Branch detection requires built-in Git extension to be enabled
8. **Stale Locks:** Locks older than 30 seconds are auto-removed (may cause issues if system is very slow)
9. **Cost Attribution:** Split evenly among active contexts (not weighted by actual usage)
10. **Report Accuracy:** Attribution assumes all active projects contributed equally to costs

## Future Enhancements

Potential areas for expansion:

- Configurable business day start time
- Configurable freshness threshold
- Weekly/yearly cost aggregation
- **Cost trend charts and visualizations**
- Budget alerts/warnings
- Multi-user support (organization accounts)
- Configurable polling interval
- Lock priority system for better multi-instance coordination
- **Historical context analytics (track which projects cost the most)**
- **Weighted cost attribution based on actual Copilot API usage**
- **Export report as PDF or CSV**
- **Cost forecasting and predictions**

---

**Author:** Hauke Walden ([@hwacookie](https://github.com/hwacookie))  
**Last Updated:** February 6, 2026  
**Extension Version:** 0.0.3 (with cost report visualization)
