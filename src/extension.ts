/**
 * Copilot Meter - VS Code Extension
 * Author: Hauke Walden
 * Copyright (c) 2026 Hauke Walden
 * Licensed under MIT License
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { CostReportProvider } from './report';

const DAILY_BASELINE_KEY = 'copilotMeter.dailyBaseline';
const LAST_DATE_KEY = 'copilotMeter.lastDate';
const TEN_MINUTES_MS = 10 * 60 * 1000;
const FRESHNESS_THRESHOLD_MS = 9.5 * 60 * 1000; // 9.5 minutes
const LOCK_STALE_MS = 30 * 1000; // 30 seconds
const MAX_JITTER_MS = 5000; // 5 seconds

let statusBarItem: vscode.StatusBarItem | undefined;
let refreshInterval: NodeJS.Timeout | undefined;
let outputChannel: vscode.OutputChannel | undefined;

// Data structures for concurrent access support
interface ContextInfo {
	project: string;
	branch?: string;
	lastSeen: string;
}

interface UsageItem {
	timestamp: string;
	grossAmount: number;
	contexts: ContextInfo[];
}

interface DataStore {
	meta: {
		lastFetch: string;
	};
	history: UsageItem[];
}

export function activate(context: vscode.ExtensionContext) {
	outputChannel = vscode.window.createOutputChannel('Copilot Meter');
	statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
	statusBarItem.command = 'copilot-meter.menu';
	statusBarItem.show();



	// Menü-Befehl für StatusBar
	const menuCommand = vscode.commands.registerCommand('copilot-meter.menu', async () => {
		const pick = await vscode.window.showQuickPick([
			{ label: '$(graph) Show Cost Report', description: 'View detailed monthly and project breakdown', action: 'report' },
			{ label: '$(refresh) Refresh', description: 'Force API fetch now', action: 'refresh' },
			{ label: '$(cloud-download) Export data.json', description: 'Save history to file', action: 'export' }
		], { placeHolder: 'Copilot Meter Actions' });
		if (!pick) {
			return;
		}
		if (pick.action === 'report') {
			const store = loadDataStore();
			CostReportProvider.show(context, store);
		} else if (pick.action === 'refresh') {
			const msg = 'Copilot Meter: Manual refresh triggered.';
			vscode.window.showInformationMessage(msg);
			await updateStatus(context);
		} else if (pick.action === 'export') {
			try {
				const dbPath = getDbPath();
				if (!fs.existsSync(dbPath)) {
					vscode.window.showWarningMessage('No data available to export.');
					return;
				}
				const raw = fs.readFileSync(dbPath, 'utf-8');
				const uri = await vscode.window.showSaveDialog({
					saveLabel: 'Export data.json',
					filters: { 'JSON': ['json'] },
					defaultUri: vscode.Uri.file('copilot-meter-export.json')
				});
				if (!uri) {
					return;
				}
				await vscode.workspace.fs.writeFile(uri, Buffer.from(raw, 'utf-8'));
				vscode.window.showInformationMessage('Export successful: ' + uri.fsPath);
			} catch (err) {
				vscode.window.showErrorMessage('Export failed: ' + err);
			}
		}
	});

	// Report-Befehl
	const reportCommand = vscode.commands.registerCommand('copilot-meter.showReport', () => {
		const store = loadDataStore();
		CostReportProvider.show(context, store);
	});

	context.subscriptions.push(menuCommand, reportCommand, statusBarItem);

	void updateStatus(context);
	refreshInterval = setInterval(() => {
		void updateStatus(context);
	}, TEN_MINUTES_MS);
}

export function deactivate() {
	if (refreshInterval) {
		clearInterval(refreshInterval);
		refreshInterval = undefined;
	}
}

async function updateStatus(context: vscode.ExtensionContext): Promise<void> {
	// Add random jitter to prevent lock contention
	const jitter = Math.floor(Math.random() * MAX_JITTER_MS);
	await new Promise(resolve => setTimeout(resolve, jitter));

	if (!statusBarItem) {
		console.warn('Copilot Meter: Status bar item is undefined.');
		return;
	}

	const config = vscode.workspace.getConfiguration('copilot-meter');
	const token = config.get<string>('githubToken')?.trim() ?? '';
	const username = config.get<string>('username')?.trim() ?? '';
	const showHourly = config.get<boolean>('showHourly') ?? true;
	const showDaily = config.get<boolean>('showDaily') ?? true;
	const showMonthly = config.get<boolean>('showMonthly') ?? true;

	if (!token || !username) {
		console.warn('Copilot Meter: Missing GitHub token or username.');
		setStatusError('Missing configuration');
		
		// Show toast with hint and link to settings
		let message = 'Copilot Meter: ';
		if (!token && !username) {
			message += 'GitHub Token and Username are missing';
		} else if (!token) {
			message += 'GitHub Token is missing';
		} else {
			message += 'GitHub Username is missing';
		}
		
		vscode.window.showWarningMessage(message, 'Open Settings').then(selection => {
			if (selection === 'Open Settings') {
				vscode.commands.executeCommand('workbench.action.openSettings', 'copilot-meter');
			}
		});
		return;
	}

	// Acquire lock
	const lockAcquired = await acquireLock();
	if (!lockAcquired) {
		console.warn('Copilot Meter: Could not acquire lock, skipping this cycle');
		return;
	}

	try {
		// Load data store
		const store = loadDataStore();
		const currentContext = await getProjectContext();
		
		// Check if data is fresh (within threshold)
		const lastFetchTime = store.meta.lastFetch ? new Date(store.meta.lastFetch).getTime() : 0;
		const now = Date.now();
		const dataAge = now - lastFetchTime;
		const isFresh = dataAge < FRESHNESS_THRESHOLD_MS;

		let grossAmount: number;
		let latestTimestamp: string;

		if (isFresh && store.history.length > 0) {
			// Data is fresh - just merge context
			console.log(`Copilot Meter: Using cached data (age: ${Math.round(dataAge / 1000)}s)`);
			
			const latestEntry = store.history[store.history.length - 1];
			grossAmount = latestEntry.grossAmount;
			latestTimestamp = latestEntry.timestamp;

			// Merge context (update or add)
			const existingContextIndex = latestEntry.contexts.findIndex(
				c => c.project === currentContext.project && c.branch === currentContext.branch
			);

			if (existingContextIndex >= 0) {
				latestEntry.contexts[existingContextIndex].lastSeen = currentContext.lastSeen;
			} else {
				latestEntry.contexts.push(currentContext);
			}

			saveDataStore(store);
		} else {
			// Data is stale or missing - fetch from API
			console.log(`Copilot Meter: Fetching fresh data from GitHub API (age: ${Math.round(dataAge / 1000)}s)`);

			const response = await fetch(`https://api.github.com/users/${encodeURIComponent(username)}/settings/billing/usage`, {
				method: 'GET',
				headers: {
					Authorization: `Bearer ${token}`,
					'X-GitHub-Api-Version': '2022-11-28'
				}
			});

			if (!response.ok) {
				console.error('Copilot Meter: GitHub API error', response.status, response.statusText);
				throw new Error(`GitHub API error ${response.status}`);
			}

			const data: any = await response.json();
			
			// Parse API response
			if (!data?.usageItems || !Array.isArray(data.usageItems) || data.usageItems.length === 0) {
				throw new Error('GitHub API response missing usageItems.');
			}

			const copilotItems = data.usageItems.filter((item: any) => item.product === 'copilot');
			
			if (copilotItems.length === 0) {
				throw new Error('No Copilot usage items found.');
			}

			const latest = copilotItems[copilotItems.length - 1];
			grossAmount = latest.grossAmount;
			latestTimestamp = latest.date || new Date().toISOString();

			if (typeof grossAmount !== 'number' || Number.isNaN(grossAmount)) {
				throw new Error('GitHub API response missing grossAmount.');
			}

			// Update data store
			store.meta.lastFetch = new Date().toISOString();

			// Check if we need to add a new entry or update existing
			const lastEntry = store.history[store.history.length - 1];
			const isDuplicate = lastEntry && lastEntry.timestamp === latestTimestamp && lastEntry.grossAmount === grossAmount;

			if (!isDuplicate) {
				// New entry
				store.history.push({
					timestamp: latestTimestamp,
					grossAmount: grossAmount,
					contexts: [currentContext]
				});
			} else {
				// Update existing entry's contexts
				const existingContextIndex = lastEntry.contexts.findIndex(
					c => c.project === currentContext.project && c.branch === currentContext.branch
				);

				if (existingContextIndex >= 0) {
					lastEntry.contexts[existingContextIndex].lastSeen = currentContext.lastSeen;
				} else {
					lastEntry.contexts.push(currentContext);
				}
			}

			saveDataStore(store);
		}

		// Calculate metrics (same logic as before)
		const currentBusinessDate = getBusinessDateString();
		const lastBusinessDate = context.globalState.get<string>(LAST_DATE_KEY);
		let dailyBaseline = context.globalState.get<number>(DAILY_BASELINE_KEY) ?? grossAmount;

		if (currentBusinessDate !== lastBusinessDate) {
			dailyBaseline = grossAmount;
			await context.globalState.update(DAILY_BASELINE_KEY, dailyBaseline);
			await context.globalState.update(LAST_DATE_KEY, currentBusinessDate);
		}

		const todayAmount = Math.max(0, grossAmount - dailyBaseline);
		const hourlyAmount = calculateHourlyAmountNew(grossAmount, store);
		
		const hourlyText = formatCurrency(hourlyAmount);
		const todayText = formatCurrency(todayAmount);
		const monthText = formatCurrency(grossAmount);
		
		// Build status text
		const parts: string[] = [];
		if (showHourly) {
			parts.push(`H: ${hourlyText}`);
		}
		if (showDaily) {
			parts.push(`T: ${todayText}`);
		}
		if (showMonthly) {
			parts.push(`M: ${monthText}`);
		}
		
		const statusText = parts.length > 0 ? parts.join(' | ') : '--';
		
		// Build tooltip with active contexts
		const latestEntry = store.history[store.history.length - 1];
		const contextsList = latestEntry?.contexts
			.map(c => `${c.project}${c.branch ? ` (${c.branch})` : ''}`)
			.join(', ') || 'None';
		
		statusBarItem.color = undefined;
		statusBarItem.text = `$(graph) ${statusText}`;
		statusBarItem.tooltip = `Last updated: ${formatTime(new Date())}\nBusiness day started at: ${currentBusinessDate} 06:00\nH=Hourly, T=Today, M=Month\n\nActive contexts: ${contextsList}`;

	} catch (error) {
		const message = error instanceof Error ? error.message : 'Unknown error.';
		console.error('Copilot Meter: Error updating status:', message, error);
		
		const isNetworkError = error instanceof TypeError || 
		                       message.toLowerCase().includes('fetch') || 
		                       message.toLowerCase().includes('network') ||
		                       message.includes('API error');
		
		if (isNetworkError) {
			vscode.window.setStatusBarMessage('$(warning) Copilot Meter: Unable to connect to GitHub', 5000);
		}
		
		setStatusError(message);
	} finally {
		releaseLock();
	}
}

function setStatusError(message: string): void {
	if (!statusBarItem) {
		console.warn('Copilot Meter: setStatusError called but statusBarItem is undefined.');
		return;
	}

	statusBarItem.color = undefined;
	statusBarItem.text = '$(graph) H: -- | T: -- | M: --';
	statusBarItem.tooltip = message;
}

function getBusinessDateString(date: Date = new Date()): string {
	const adjusted = new Date(date.getTime() - 6 * 60 * 60 * 1000);
	const year = adjusted.getFullYear();
	const month = String(adjusted.getMonth() + 1).padStart(2, '0');
	const day = String(adjusted.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

function formatCurrency(value: number): string {
	return value.toFixed(2);
}

function formatTime(date: Date): string {
	const hours = String(date.getHours()).padStart(2, '0');
	const minutes = String(date.getMinutes()).padStart(2, '0');
	const seconds = String(date.getSeconds()).padStart(2, '0');
	return `${hours}:${minutes}:${seconds}`;
}

function calculateHourlyAmount(currentAmount: number): number {
	try {
		const fs = require('fs');
		const path = require('path');
		const dbPath = path.join(__dirname, '..', 'data.json');
		
		if (!fs.existsSync(dbPath)) {
			return 0;
		}
		
		const raw = fs.readFileSync(dbPath, 'utf-8');
		const data: Array<{timestamp: string, grossAmount: number}> = JSON.parse(raw);
		
		if (data.length === 0) {
			return 0;
		}
		
		// Finde Wert von vor einer Stunde (oder ältesten verfügbaren Wert)
		const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
		
		// Finde den nächstgelegenen Wert, der älter als eine Stunde ist
		let baselineAmount = data[0].grossAmount; // Fallback: ältester Wert
		
		for (const entry of data) {
			const entryTime = new Date(entry.timestamp);
			if (entryTime <= oneHourAgo) {
				baselineAmount = entry.grossAmount;
			} else {
				break;
			}
		}
		
		return Math.max(0, currentAmount - baselineAmount);
	} catch (err) {
		console.error('Copilot Meter: Error calculating hourly amount:', err);
		return 0;
	}
}

function calculateHourlyAmountNew(currentAmount: number, store: DataStore): number {
	try {
		if (store.history.length === 0) {
			return 0;
		}
		
		const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
		
		// Find closest value older than one hour
		let baselineAmount = store.history[0].grossAmount;
		
		for (const entry of store.history) {
			const entryTime = new Date(entry.timestamp);
			if (entryTime <= oneHourAgo) {
				baselineAmount = entry.grossAmount;
			} else {
				break;
			}
		}
		
		return Math.max(0, currentAmount - baselineAmount);
	} catch (err) {
		console.error('Copilot Meter: Error calculating hourly amount:', err);
		return 0;
	}
}

// =========================
// Path Helpers
// =========================

function getDbPath(): string {
	return path.join(__dirname, '..', 'data.json');
}

function getLockPath(): string {
	return path.join(__dirname, '..', 'data.json.lock');
}

// =========================
// Project Context Detection
// =========================

async function getProjectContext(): Promise<ContextInfo> {
	const workspaceName = vscode.workspace.workspaceFolders?.[0]?.name ?? 'unknown';
	let branchName: string | undefined = undefined;

	try {
		const gitExtension = vscode.extensions.getExtension('vscode.git')?.exports;
		if (gitExtension) {
			const api = gitExtension.getAPI(1);
			const repo = api?.repositories?.[0];
			if (repo?.state?.HEAD?.name) {
				branchName = repo.state.HEAD.name;
			}
		}
	} catch (err) {
		console.warn('Copilot Meter: Could not detect Git branch:', err);
	}

	return {
		project: workspaceName,
		branch: branchName,
		lastSeen: new Date().toISOString()
	};
}

// =========================
// Data Store Management
// =========================

function loadDataStore(): DataStore {
	const dbPath = getDbPath();
	
	if (!fs.existsSync(dbPath)) {
		return {
			meta: { lastFetch: '' },
			history: []
		};
	}

	try {
		const raw = fs.readFileSync(dbPath, 'utf-8');
		const parsed = JSON.parse(raw);

		// Migration: Old format (Array) -> New format
		if (Array.isArray(parsed)) {
			console.log('Copilot Meter: Migrating old data format to new structure');
			const migratedHistory: UsageItem[] = parsed.map((entry: any) => ({
				timestamp: entry.timestamp,
				grossAmount: entry.grossAmount,
				contexts: []
			}));
			
			const migrated: DataStore = {
				meta: { lastFetch: '' },
				history: migratedHistory
			};
			
			saveDataStore(migrated);
			return migrated;
		}

		// Already new format
		return parsed as DataStore;
	} catch (err) {
		console.error('Copilot Meter: Error loading data store:', err);
		return {
			meta: { lastFetch: '' },
			history: []
		};
	}
}

function saveDataStore(store: DataStore): void {
	const dbPath = getDbPath();
	try {
		fs.writeFileSync(dbPath, JSON.stringify(store, null, 2), 'utf-8');
	} catch (err) {
		console.error('Copilot Meter: Error saving data store:', err);
	}
}

// =========================
// File Locking
// =========================

async function acquireLock(): Promise<boolean> {
	const lockPath = getLockPath();
	const maxRetries = 10;
	const retryDelay = 500;

	for (let i = 0; i < maxRetries; i++) {
		try {
			// Check if lock exists
			if (fs.existsSync(lockPath)) {
				const stats = fs.statSync(lockPath);
				const lockAge = Date.now() - stats.mtimeMs;

				// Stale lock detection
				if (lockAge > LOCK_STALE_MS) {
					console.warn(`Copilot Meter: Removing stale lock (age: ${lockAge}ms)`);
					fs.unlinkSync(lockPath);
				} else {
					// Lock is fresh, wait and retry
					await new Promise(resolve => setTimeout(resolve, retryDelay));
					continue;
				}
			}

			// Try to acquire lock
			fs.writeFileSync(lockPath, JSON.stringify({
				timestamp: new Date().toISOString(),
				pid: process.pid
			}));
			
			return true;
		} catch (err) {
			console.warn(`Copilot Meter: Lock acquisition attempt ${i + 1} failed:`, err);
			await new Promise(resolve => setTimeout(resolve, retryDelay));
		}
	}

	console.error('Copilot Meter: Failed to acquire lock after maximum retries');
	return false;
}

function releaseLock(): void {
	const lockPath = getLockPath();
	try {
		if (fs.existsSync(lockPath)) {
			fs.unlinkSync(lockPath);
		}
	} catch (err) {
		console.error('Copilot Meter: Error releasing lock:', err);
	}
}
