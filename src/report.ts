/**
 * Copilot Meter - Cost Report Provider
 * Author: Hauke Walden
 * Copyright (c) 2026 Hauke Walden
 * Licensed under MIT License
 */

import * as vscode from 'vscode';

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

interface BranchCost {
	branch: string;
	cost: number;
}

interface ProjectCost {
	project: string;
	cost: number;
	branches: Map<string, number>;
}

interface MonthlyCost {
	month: string;
	totalCost: number;
	projects: Map<string, ProjectCost>;
}

export class CostReportProvider {
	public static show(context: vscode.ExtensionContext, store: DataStore) {
		const panel = vscode.window.createWebviewPanel(
			'copilotCostReport',
			'Copilot Costs',
			vscode.ViewColumn.One,
			{
				enableScripts: true
			}
		);

		const reportData = this.calculateCostAttribution(store);
		panel.webview.html = this.getWebviewContent(reportData);
	}

	private static calculateCostAttribution(store: DataStore): Map<string, MonthlyCost> {
		const monthlyData = new Map<string, MonthlyCost>();

		if (!store.history || store.history.length === 0) {
			return monthlyData;
		}

		// Sort by timestamp
		const sortedHistory = [...store.history].sort((a, b) => 
			new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
		);

		// Process each entry starting from index 1
		for (let i = 1; i < sortedHistory.length; i++) {
			const current = sortedHistory[i];
			const previous = sortedHistory[i - 1];

			// Calculate delta
			let deltaCost = current.grossAmount - previous.grossAmount;

			// Handle billing cycle reset
			if (deltaCost < 0) {
				deltaCost = current.grossAmount;
			}

			// Skip if no cost change
			if (deltaCost === 0) {
				continue;
			}

			// Get month key (YYYY-MM)
			const date = new Date(current.timestamp);
			const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

			// Initialize month if not exists
			if (!monthlyData.has(monthKey)) {
				monthlyData.set(monthKey, {
					month: monthKey,
					totalCost: 0,
					projects: new Map<string, ProjectCost>()
				});
			}

			const monthData = monthlyData.get(monthKey)!;
			monthData.totalCost = Math.max(monthData.totalCost, current.grossAmount);

			// Attribute costs to contexts
			const contexts = current.contexts && current.contexts.length > 0 
				? current.contexts 
				: [{ project: 'Unknown', branch: undefined, lastSeen: current.timestamp }];

			const costPerContext = deltaCost / contexts.length;

			for (const ctx of contexts) {
				const projectName = ctx.project || 'Unknown';
				const branchName = ctx.branch || 'main';

				// Initialize project if not exists
				if (!monthData.projects.has(projectName)) {
					monthData.projects.set(projectName, {
						project: projectName,
						cost: 0,
						branches: new Map<string, number>()
					});
				}

				const projectData = monthData.projects.get(projectName)!;
				projectData.cost += costPerContext;

				// Initialize branch if not exists
				if (!projectData.branches.has(branchName)) {
					projectData.branches.set(branchName, 0);
				}

				projectData.branches.set(branchName, projectData.branches.get(branchName)! + costPerContext);
			}
		}

		return monthlyData;
	}

	private static getWebviewContent(monthlyData: Map<string, MonthlyCost>): string {
		// Sort months descending (most recent first)
		const sortedMonths = Array.from(monthlyData.entries())
			.sort((a, b) => b[0].localeCompare(a[0]))
			.slice(0, 12); // Last 12 months

		// Get current month
		const now = new Date();
		const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
		const currentMonthData = monthlyData.get(currentMonthKey);

		// Generate monthly history HTML
		let monthlyHistoryHtml = '';
		if (sortedMonths.length === 0) {
			monthlyHistoryHtml = '<tr><td colspan="3" style="text-align: center; color: var(--vscode-descriptionForeground);">No data available yet</td></tr>';
		} else {
			for (const [monthKey, monthData] of sortedMonths) {
				const monthName = this.formatMonthName(monthKey);
				const trend = this.calculateTrend(sortedMonths, monthKey);
				monthlyHistoryHtml += `
					<tr>
						<td><strong>${monthName}</strong></td>
						<td style="text-align: right; font-family: monospace;">$${monthData.totalCost.toFixed(2)}</td>
						<td style="text-align: center;">${trend}</td>
					</tr>
				`;
			}
		}

		// Generate current month breakdown HTML
		let breakdownHtml = '';
		if (!currentMonthData || currentMonthData.projects.size === 0) {
			breakdownHtml = '<p style="color: var(--vscode-descriptionForeground); text-align: center;">No data for current month</p>';
		} else {
			// Sort projects by cost descending
			const sortedProjects = Array.from(currentMonthData.projects.values())
				.sort((a, b) => b.cost - a.cost);

			breakdownHtml = '<ul class="project-list">';
			for (const project of sortedProjects) {
				breakdownHtml += `
					<li class="project-item">
						<div class="project-header">
							<span class="icon">📂</span>
							<strong>${this.escapeHtml(project.project)}</strong>
							<span class="cost">$${project.cost.toFixed(2)}</span>
						</div>
						<ul class="branch-list">
				`;

				// Sort branches by cost descending
				const sortedBranches = Array.from(project.branches.entries())
					.sort((a, b) => b[1] - a[1]);

				for (const [branch, cost] of sortedBranches) {
					breakdownHtml += `
						<li class="branch-item">
							<span class="icon">⌛</span>
							<span class="branch-name">${this.escapeHtml(branch)}</span>
							<span class="cost">$${cost.toFixed(2)}</span>
						</li>
					`;
				}

				breakdownHtml += `
						</ul>
					</li>
				`;
			}
			breakdownHtml += '</ul>';
		}

		return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>Copilot Costs</title>
	<style>
		body {
			font-family: var(--vscode-font-family);
			font-size: var(--vscode-font-size);
			color: var(--vscode-editor-foreground);
			background-color: var(--vscode-editor-background);
			padding: 20px;
			line-height: 1.6;
		}

		h1 {
			font-size: 24px;
			font-weight: 600;
			margin-bottom: 8px;
			color: var(--vscode-editor-foreground);
		}

		h2 {
			font-size: 18px;
			font-weight: 600;
			margin-top: 30px;
			margin-bottom: 15px;
			color: var(--vscode-editor-foreground);
			border-bottom: 1px solid var(--vscode-panel-border);
			padding-bottom: 8px;
		}

		.section {
			margin-bottom: 40px;
		}

		table {
			width: 100%;
			border-collapse: collapse;
			margin-top: 15px;
		}

		th {
			text-align: left;
			padding: 10px;
			background-color: var(--vscode-list-hoverBackground);
			font-weight: 600;
			border-bottom: 2px solid var(--vscode-panel-border);
		}

		td {
			padding: 8px 10px;
			border-bottom: 1px solid var(--vscode-panel-border);
		}

		tr:hover {
			background-color: var(--vscode-list-hoverBackground);
		}

		.project-list {
			list-style: none;
			padding: 0;
			margin: 0;
		}

		.project-item {
			margin-bottom: 20px;
			padding: 12px;
			background-color: var(--vscode-list-hoverBackground);
			border-radius: 4px;
		}

		.project-header {
			display: flex;
			align-items: center;
			gap: 8px;
			margin-bottom: 8px;
		}

		.project-header .cost {
			margin-left: auto;
			font-family: monospace;
			font-size: 14px;
			color: var(--vscode-charts-green);
		}

		.branch-list {
			list-style: none;
			padding-left: 30px;
			margin: 0;
		}

		.branch-item {
			display: flex;
			align-items: center;
			gap: 8px;
			padding: 6px 0;
			color: var(--vscode-descriptionForeground);
		}

		.branch-name {
			flex: 1;
			font-family: monospace;
			font-size: 13px;
		}

		.branch-item .cost {
			font-family: monospace;
			font-size: 13px;
			color: var(--vscode-charts-green);
		}

		.icon {
			font-size: 16px;
		}

		.trend-up {
			color: var(--vscode-charts-red);
		}

		.trend-down {
			color: var(--vscode-charts-green);
		}

		.trend-neutral {
			color: var(--vscode-descriptionForeground);
		}
	</style>
</head>
<body>
	<h1>📊 Copilot Cost Report</h1>

	<div class="section">
		<h2>Monthly History</h2>
		<table>
			<thead>
				<tr>
					<th>Month</th>
					<th style="text-align: right;">Total Cost</th>
					<th style="text-align: center;">Trend</th>
				</tr>
			</thead>
			<tbody>
				${monthlyHistoryHtml}
			</tbody>
		</table>
	</div>

	<div class="section">
		<h2>Cost Breakdown (Current Month)</h2>
		${breakdownHtml}
	</div>
</body>
</html>`;
	}

	private static formatMonthName(monthKey: string): string {
		const [year, month] = monthKey.split('-');
		const date = new Date(parseInt(year), parseInt(month) - 1);
		return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
	}

	private static calculateTrend(sortedMonths: [string, MonthlyCost][], currentMonthKey: string): string {
		const currentIndex = sortedMonths.findIndex(([key]) => key === currentMonthKey);
		
		if (currentIndex === -1 || currentIndex === sortedMonths.length - 1) {
			return '<span class="trend-neutral">—</span>';
		}

		const currentCost = sortedMonths[currentIndex][1].totalCost;
		const previousCost = sortedMonths[currentIndex + 1][1].totalCost;

		if (previousCost === 0) {
			return '<span class="trend-neutral">—</span>';
		}

		const change = ((currentCost - previousCost) / previousCost) * 100;

		if (change > 5) {
			return `<span class="trend-up">↑ ${change.toFixed(0)}%</span>`;
		} else if (change < -5) {
			return `<span class="trend-down">↓ ${Math.abs(change).toFixed(0)}%</span>`;
		} else {
			return '<span class="trend-neutral">→</span>';
		}
	}

	private static escapeHtml(text: string): string {
		const div = { textContent: text } as any;
		const element = { innerHTML: '' };
		element.innerHTML = div.textContent;
		return text.replace(/[&<>"']/g, (char) => {
			const entities: { [key: string]: string } = {
				'&': '&amp;',
				'<': '&lt;',
				'>': '&gt;',
				'"': '&quot;',
				"'": '&#39;'
			};
			return entities[char] || char;
		});
	}
}
