const { Plugin, PluginSettingTab, Setting, ItemView, Notice, debounce } = require('obsidian');
const { ViewPlugin, Decoration, WidgetType } = require('@codemirror/view');
const { RangeSetBuilder } = require('@codemirror/state');
const { syntaxTree } = require('@codemirror/language');

const MONTHS = {
	january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
	july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
};

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// Groups: 1 = LEFT|PASSED, 2 = START|EVERY, 3 = the date or recurrence value.
const TIMER_PATTERN = String.raw`\[!TIME(LEFT|PASSED),\s*(START|EVERY):\s*([^\]]+)\]`;
const timerRegex = () => new RegExp(TIMER_PATTERN, 'gi');

const TIMER_LIST_VIEW = 'inline-timer-list';
const HIGHLIGHT_CLASS = 'inline-time-timer-highlight';

class TimerWidget extends WidgetType {
	constructor(data, plugin) {
		super();
		this.data = data;
		this.plugin = plugin;
	}

	eq(other) {
		return JSON.stringify(this.data) === JSON.stringify(other.data);
	}

	toDOM() {
		return this.plugin.createTimerSpan(this.data);
	}

	ignoreEvent() { return false; }
}

class TimerListView extends ItemView {
	constructor(leaf, plugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType() { return TIMER_LIST_VIEW; }
	getDisplayText() { return 'Timers'; }
	getIcon() { return 'timer'; }

	async onOpen() {
		const queueRefresh = debounce(() => this.refresh(), 500, true);
		for (const event of ['modify', 'create', 'delete', 'rename']) {
			this.registerEvent(this.app.vault.on(event, queueRefresh));
		}
		// Timers move between groups as they expire, so regroup every minute.
		this.registerInterval(window.setInterval(() => this.refresh(), 60 * 1000));
		await this.refresh();
	}

	async refresh() {
		const timers = await this.plugin.findVaultTimers();
		const now = new Date();
		const upcoming = timers.filter(t => t.data.mode === 'LEFT' && t.target >= now).sort((a, b) => a.target - b.target);
		const expired = timers.filter(t => t.data.mode === 'LEFT' && t.target < now).sort((a, b) => b.target - a.target);
		const countingUp = timers.filter(t => t.data.mode === 'PASSED').sort((a, b) => b.target - a.target);

		const root = this.contentEl;
		root.empty();
		root.addClass('inline-timer-list');
		if (timers.length === 0) {
			root.createDiv({ cls: 'pane-empty', text: 'No timers in this vault' });
			return;
		}

		for (const [title, group] of [['Upcoming', upcoming], ['Expired', expired], ['Counting up', countingUp]]) {
			if (group.length === 0) continue;
			const heading = root.createDiv({ cls: 'inline-timer-list-heading' });
			heading.createSpan({ text: title });
			if (group === expired) {
				const archiveAll = heading.createEl('button', { cls: 'inline-timer-list-archive', text: 'Archive all' });
				archiveAll.addEventListener('click', async () => {
					await this.plugin.archiveTimers(expired);
					new Notice(`Archived ${expired.length} timer${expired.length === 1 ? '' : 's'}`);
				});
			}
			for (const timer of group) this.renderRow(root, timer);
		}
	}

	renderRow(root, timer) {
		const row = root.createDiv({ cls: 'inline-timer-list-row' });
		const open = row.createEl('button', {
			cls: 'inline-timer-list-open',
			attr: { title: timer.file.path },
		});
		open.createSpan({ cls: 'inline-timer-list-label', text: timer.label });
		const expired = timer.data.mode === 'LEFT' && timer.target < new Date();
		if (expired) {
			open.createSpan({ cls: 'inline-timer-list-date', text: timer.value });
		} else {
			open.append(this.plugin.createTimerSpan(timer.data));
		}
		open.addEventListener('click', () => {
			this.app.workspace.getLeaf(false).openFile(timer.file, { eState: { line: timer.line } });
		});

		if (expired) {
			const archive = row.createEl('button', {
				cls: 'inline-timer-list-archive',
				attr: { title: 'Replace with plain date' },
			});
			archive.setText('Archive');
			archive.addEventListener('click', () => this.plugin.archiveTimers([timer]));
		}
	}
}

module.exports = class InlineTimePlugin extends Plugin {
	tickInterval = null;
	editorExtensions = [];

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new InlineTimeSettingTab(this.app, this));
		this.applyHighlight();

		this.addCommand({
			id: 'insert-countdown-block',
			name: 'Insert countdown block',
			editorCallback: (editor) => this.insertTimerBlock(editor, 'TIMELEFT', 'START'),
		});

		this.addCommand({
			id: 'insert-recurring-countdown-block',
			name: 'Insert recurring countdown block',
			editorCallback: (editor) => this.insertTimerBlock(editor, 'TIMELEFT', 'EVERY'),
		});

		this.addCommand({
			id: 'insert-count-up-block',
			name: 'Insert count-up block',
			editorCallback: (editor) => this.insertTimerBlock(editor, 'TIMEPASSED', 'START'),
		});

		this.registerView(TIMER_LIST_VIEW, (leaf) => new TimerListView(leaf, this));
		this.addCommand({
			id: 'open-timer-list',
			name: 'Open timer list',
			callback: () => this.activateTimerList(),
		});
		this.addRibbonIcon('timer', 'Open timer list', () => this.activateTimerList());

		this.registerMarkdownPostProcessor((element) => {
			this.processTimeTags(element);
		});

		this.tickInterval = setInterval(() => {
			this.updateAllTimers();
		}, 1000);

		this.registerEditorExtension(this.editorExtensions);
		this.setupEditorExtension();

		// When Sync updates the plugin mid-session, Live Preview tables keep the old version's
		// render until the note is rebuilt. rebuildView is undocumented, so guard it.
		if (this.app.workspace.layoutReady) {
			for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
				if (typeof leaf.rebuildView === 'function') leaf.rebuildView();
			}
		}
	}

	onunload() {
		clearInterval(this.tickInterval);
		document.body.removeClass(HIGHLIGHT_CLASS);
	}

	applyHighlight() {
		document.body.toggleClass(HIGHLIGHT_CLASS, this.settings.highlight);
	}

	insertTimerBlock(editor, tag, kind) {
		const placeholder = kind === 'EVERY' ? 'Thu 14:00' : `${this.settings.dateFormat} HH:MM`;
		const prefix = `[!${tag}, ${kind}: `;
		const from = editor.getCursor('from');
		editor.replaceSelection(`${prefix}${placeholder}]`);

		// Select the placeholder so typing replaces it with a real date.
		const start = { line: from.line, ch: from.ch + prefix.length };
		editor.setSelection(start, { line: start.line, ch: start.ch + placeholder.length });

		const timeZone = this.timeZoneName();
		new Notice(kind === 'EVERY'
			? `Use a weekday (Thu) or day of the month (22nd), then an optional time. Times are in ${timeZone}.`
			: `Use ${this.settings.dateFormat}, then an optional time like 14:00 or 2pm. Times are in ${timeZone}.`);
	}

	async activateTimerList() {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(TIMER_LIST_VIEW)[0];
		if (!leaf) {
			leaf = workspace.getRightLeaf(false);
			await leaf.setViewState({ type: TIMER_LIST_VIEW, active: true });
		}
		workspace.revealLeaf(leaf);
	}

	setupEditorExtension() {
		this.editorExtensions.length = 0;
		if (this.settings.livePreviewCountdown) {
			this.editorExtensions.push(this.buildTimerViewPlugin());
		}
		this.app.workspace.updateOptions();
	}

	buildTimerViewPlugin() {
		const plugin = this;
		return ViewPlugin.fromClass(class {
			constructor(view) {
				this.decorations = this.buildDecorations(view);
			}

			update(update) {
				if (update.docChanged || update.viewportChanged || update.selectionSet) {
					this.decorations = this.buildDecorations(update.view);
				}
			}

			buildDecorations(view) {
				const builder = new RangeSetBuilder();
				const regex = timerRegex();

				for (const { from, to } of view.visibleRanges) {
					const text = view.state.doc.sliceString(from, to);
					let match;
					regex.lastIndex = 0;
					while ((match = regex.exec(text)) !== null) {
						const start = from + match.index;
						const end = start + match[0].length;
						const selectionTouchesTimer = view.state.selection.ranges.some(range =>
							range.from <= end && range.to >= start
						);
						if (selectionTouchesTimer) continue;
						// Leave timers inside inline code and code blocks as written, matching Reading view.
						if (/code/.test(syntaxTree(view.state).resolveInner(start + 1, 1).name)) continue;

						const data = plugin.parseTimerData(match[1], match[2], match[3].trim());
						if (!data) continue;

						builder.add(start, end, Decoration.replace({
							widget: new TimerWidget(data, plugin),
							inclusive: false,
						}));
					}
				}

				return builder.finish();
			}
		}, {
			decorations: v => v.decorations,
		});
	}

	parseTimerData(mode, kind, value) {
		mode = mode.toUpperCase();
		if (kind.toUpperCase() === 'EVERY') return this.parseRecurrence(mode, value);

		const written = this.parseMonthNameDate(mode, value);
		if (written) return written;

		// Year-first dates are unambiguous, so they parse under any Date Format setting.
		const yearFirst = value.match(/^(\d{4})([\/-])(\d{1,2})\2(\d{1,2})(?:\s+(.+))?$/);
		if (yearFirst) {
			const [_, Y, __, M, D, T] = yearFirst;
			return this.buildTimerData(mode, +Y, +M, +D, T);
		}

		const numeric = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(.+))?$/);
		if (numeric) {
			const [_, A, B, Y, T] = numeric;
			const day = this.settings.dateFormat === 'DD/MM/YYYY' ? +A : +B;
			const month = this.settings.dateFormat === 'DD/MM/YYYY' ? +B : +A;
			return this.buildTimerData(mode, +Y, month, day, T);
		}

		return null;
	}

	// "Thu 2pm" repeats weekly; "22nd 9:00" repeats monthly, on the last day in shorter months.
	parseRecurrence(mode, value) {
		if (mode !== 'LEFT') return null;
		const match = value.trim().toLowerCase().match(/^(\S+)(?:\s+(.+))?$/);
		if (!match) return null;

		let every;
		const dayOfMonth = match[1].match(/^(\d{1,2})(?:st|nd|rd|th)?$/);
		if (dayOfMonth) {
			const day = +dayOfMonth[1];
			if (day < 1 || day > 31) return null;
			every = { dayOfMonth: day };
		} else {
			const weekday = WEEKDAYS.findIndex(name => match[1].length >= 3 && name.startsWith(match[1]));
			if (weekday === -1) return null;
			every = { weekday };
		}

		const time = this.resolveTime(mode, match[2]);
		if (!time) return null;
		return { mode, every, hour: time.hour, minute: time.minute, hasExplicitTime: Boolean(match[2]) };
	}

	buildTimerData(mode, year, month, day, timeStr) {
		if (!this.isValidDate(year, month, day)) return null;
		const time = this.resolveTime(mode, timeStr);
		if (!time) return null;
		return { mode, year, month, day, hour: time.hour, minute: time.minute, hasExplicitTime: Boolean(timeStr && timeStr.trim()) };
	}

	resolveTime(mode, timeStr) {
		if (timeStr && timeStr.trim()) return this.parseTime(timeStr);
		return mode === 'LEFT' && this.settings.dateOnlyEndOfDay
			? { hour: 23, minute: 59 }
			: { hour: 0, minute: 0 };
	}

	isValidDate(year, month, day) {
		if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1) return false;
		return day <= new Date(year, month, 0).getDate();
	}

	parseTime(timeStr) {
		if (!timeStr) return { hour: 0, minute: 0 };
		const time = timeStr.trim().toLowerCase();
		let match;

		if ((match = time.match(/^(\d{1,2})(am|pm)$/))) {
			let hour = +match[1];
			if (hour < 1 || hour > 12) return null;
			if (match[2] === 'pm' && hour !== 12) hour += 12;
			if (match[2] === 'am' && hour === 12) hour = 0;
			return { hour, minute: 0 };
		}

		if ((match = time.match(/^(\d{1,2}):(\d{2})(am|pm)?$/))) {
			let hour = +match[1];
			const minute = +match[2];
			if (minute > 59) return null;
			if (match[3]) {
				if (hour < 1 || hour > 12) return null;
				if (match[3] === 'pm' && hour !== 12) hour += 12;
				if (match[3] === 'am' && hour === 12) hour = 0;
			} else if (hour > 23) {
				return null;
			}
			return { hour, minute };
		}

		if ((match = time.match(/^(\d{3,4})$/))) {
			const digits = match[1].padStart(4, '0');
			const hour = +digits.slice(0, 2);
			const minute = +digits.slice(2);
			return hour <= 23 && minute <= 59 ? { hour, minute } : null;
		}

		if ((match = time.match(/^(\d{1,2})$/))) {
			const hour = +match[1];
			return hour <= 23 ? { hour, minute: 0 } : null;
		}

		return null;
	}

	processTimeTags(element) {
		const regex = timerRegex();
		const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
			acceptNode: (node) => {
				const parent = node.parentElement;
				if (!parent || parent.closest('code, pre, a, .inline-time-timer')) return NodeFilter.FILTER_REJECT;
				regex.lastIndex = 0;
				return regex.test(node.textContent) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
			},
		});
		const textNodes = [];
		while (walker.nextNode()) textNodes.push(walker.currentNode);

		for (const textNode of textNodes) {
			const fragment = document.createDocumentFragment();
			let lastIndex = 0;
			regex.lastIndex = 0;
			for (const match of textNode.textContent.matchAll(regex)) {
				const data = this.parseTimerData(match[1], match[2], match[3].trim());
				if (!data) continue;
				fragment.append(textNode.textContent.slice(lastIndex, match.index));
				fragment.append(this.createTimerSpan(data));
				lastIndex = match.index + match[0].length;
			}
			if (lastIndex === 0) continue;
			fragment.append(textNode.textContent.slice(lastIndex));
			textNode.replaceWith(fragment);
		}
	}

	parseMonthNameDate(mode, str) {
		str = str.trim().toLowerCase();
		const regex1 = /^(\d{1,2})\s+([a-z]+)\s+(\d{4})(?:\s+(.+))?$/;
		const regex2 = /^([a-z]+)\s+(\d{1,2})\s+(\d{4})(?:\s+(.+))?$/;
		const m = str.match(regex1) || str.match(regex2);
		if (!m) return null;
		const day = isNaN(m[1]) ? +m[2] : +m[1];
		const monthName = isNaN(m[1]) ? m[1] : m[2];
		const month = MONTHS[monthName] == null ? null : MONTHS[monthName] + 1;
		if (month == null) return null;
		return this.buildTimerData(mode, +m[3], month, day, m[4]);
	}

	createTargetDate(data, now = new Date()) {
		if (data.every) return this.nextOccurrence(data, now);
		return this.zonedDate(data.year, data.month - 1, data.day, data.hour, data.minute);
	}

	nextOccurrence({ every, hour, minute }, now) {
		const today = this.wallClock(now);
		if (every.weekday != null) {
			const weekdayToday = new Date(Date.UTC(today.year, today.month, today.day)).getUTCDay();
			const daysAhead = (every.weekday - weekdayToday + 7) % 7;
			for (const extra of [0, 7]) {
				const date = this.zonedDate(today.year, today.month, today.day + daysAhead + extra, hour, minute);
				if (date > now) return date;
			}
		}

		// This month's occurrence, or next month's if it has already passed.
		for (const offset of [0, 1]) {
			const month = today.month + offset;
			const lastDay = new Date(Date.UTC(today.year, month + 1, 0)).getUTCDate();
			const date = this.zonedDate(today.year, month, Math.min(every.dayOfMonth, lastDay), hour, minute);
			if (date > now) return date;
		}
	}

	timeZoneName() {
		return this.settings.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
	}

	// The calendar date and time in the configured zone at a given instant.
	wallClock(instant) {
		if (!this.settings.timeZone) {
			return { year: instant.getFullYear(), month: instant.getMonth(), day: instant.getDate() };
		}
		if (!this.zoneFormatter || this.zoneFormatter.resolvedOptions().timeZone !== this.settings.timeZone) {
			this.zoneFormatter = new Intl.DateTimeFormat('en-US', {
				timeZone: this.settings.timeZone, hourCycle: 'h23',
				year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
			});
		}
		const parts = {};
		for (const { type, value } of this.zoneFormatter.formatToParts(instant)) parts[type] = +value;
		return { year: parts.year, month: parts.month - 1, day: parts.day, hour: parts.hour, minute: parts.minute, second: parts.second };
	}

	// Converts a date and time in the configured zone to an instant. Overflowing days roll into the next month.
	zonedDate(year, month, day, hour, minute) {
		if (!this.settings.timeZone) return new Date(year, month, day, hour, minute, 0, 0);
		const asUtc = Date.UTC(year, month, day, hour, minute);
		const offsetAt = (instant) => {
			const wall = this.wallClock(new Date(instant));
			return Date.UTC(wall.year, wall.month, wall.day, wall.hour, wall.minute, wall.second) - Math.floor(instant / 1000) * 1000;
		};
		// Correct twice so dates near a daylight saving change use that day's offset.
		let instant = asUtc - offsetAt(asUtc);
		instant = asUtc - offsetAt(instant);
		return new Date(instant);
	}

	createTimerSpan(data) {
		const span = document.createElement('span');
		span.className = 'inline-time-timer';
		span.setAttribute('data-time', JSON.stringify(data));
		this.renderTimer(span, data);
		return span;
	}

	renderTimer(span, data) {
		const target = this.createTargetDate(data);
		span.textContent = this.getTimeText(data, target);
		span.classList.toggle('is-expired', data.mode === 'LEFT' && target < new Date());
	}

	updateAllTimers() {
		document.querySelectorAll('span.inline-time-timer').forEach(span => {
			this.renderTimer(span, JSON.parse(span.getAttribute('data-time')));
		});
	}

	// Scans the vault for timers outside code, for the timer list.
	async findVaultTimers() {
		const now = new Date();
		const timers = [];
		for (const file of this.app.vault.getMarkdownFiles()) {
			const content = await this.app.vault.cachedRead(file);
			if (!/\[!TIME/i.test(content)) continue;

			const lines = content.split('\n');
			let inCodeFence = false;
			let heading = '';
			lines.forEach((line, lineNumber) => {
				if (/^\s*(```|~~~)/.test(line)) inCodeFence = !inCodeFence;
				if (inCodeFence) return;
				const headingMatch = line.match(/^#{1,6}\s+(.*)$/);
				if (headingMatch) heading = this.cleanLabel(headingMatch[1]);
				for (const match of line.matchAll(timerRegex())) {
					const insideInlineCode = (line.slice(0, match.index).match(/`/g) || []).length % 2 === 1;
					if (insideInlineCode) continue;
					const data = this.parseTimerData(match[1], match[2], match[3].trim());
					if (!data) continue;
					timers.push({
						file,
						line: lineNumber,
						raw: match[0],
						value: match[3].trim(),
						data,
						target: this.createTargetDate(data, now),
						label: this.describeTimer(lines, lineNumber, match.index) || heading || file.basename,
					});
				}
			});
		}
		return timers;
	}

	// Labels a timer by the text around it, or by its row and column in a table.
	describeTimer(lines, lineNumber, index) {
		const line = lines[lineNumber];
		if (!line.trim().startsWith('|')) {
			return this.cleanLabel(line.slice(0, index)) || this.cleanLabel(line);
		}

		let headerLine = lineNumber;
		while (headerLine > 0 && lines[headerLine - 1].trim().startsWith('|')) headerLine--;
		const cells = (text) => text.trim().replace(/^\||\|$/g, '').split('|');
		const column = line.slice(0, index).split('|').length - 2;
		const rowName = this.cleanLabel(cells(line)[0] || '');
		const columnName = headerLine === lineNumber ? '' : this.cleanLabel(cells(lines[headerLine])[column] || '');
		return [rowName, columnName].filter(Boolean).join(' · ');
	}

	cleanLabel(text) {
		return text
			.replace(timerRegex(), '')
			.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
			.replace(/[*_#>`=~|]/g, '')
			.replace(/^\s*(?:[-+]|\d+\.)\s+(?:\[.\]\s+)?/, '')
			.replace(/[\s:–—-]+$/, '')
			.replace(/\s+/g, ' ')
			.trim();
	}

	// Replaces expired countdowns with the italic date they counted down to, writing each note once.
	async archiveTimers(timers) {
		const byFile = new Map();
		for (const timer of timers) {
			if (!byFile.has(timer.file)) byFile.set(timer.file, []);
			byFile.get(timer.file).push(timer);
		}

		for (const [file, fileTimers] of byFile) {
			await this.app.vault.process(file, (content) => {
				const lines = content.split('\n');
				for (const timer of fileTimers) {
					if (lines[timer.line] && lines[timer.line].includes(timer.raw)) {
						lines[timer.line] = lines[timer.line].replace(timer.raw, `*${timer.value}*`);
					}
				}
				return lines.join('\n');
			});
		}
	}

	getTimeText(data, dt = this.createTargetDate(data)) {
		const { mode } = data;
		if (!dt || isNaN(dt)) return '⚠ Invalid Timer';
		const now = new Date();
		if (mode === 'LEFT' && dt < now) return this.settings.expiredText;
		if (mode === 'PASSED' && dt > now) return this.settings.notStartedText;

		const start = mode === 'LEFT' ? now : dt;
		const end = mode === 'LEFT' ? dt : now;
		const breakdown = this.getCalendarBreakdown(start, end);
		const visibleUnits = ['year', 'month', 'day', 'hour', 'minute', 'second'].filter(unit =>
			this.settings.unitsDisplay.includes(unit)
			&& (unit !== 'minute' || this.settings.showMinutes)
			&& (unit !== 'second' || this.settings.showSeconds)
		);
		const smallestVisibleUnit = visibleUnits.at(-1);
		if (
			this.settings.roundUpDays
			&& ['year', 'month', 'day'].includes(smallestVisibleUnit)
			&& breakdown.remainderMs > 0
		) {
			breakdown[smallestVisibleUnit]++;
		}

		let result = [];
		for (const unit of ['year', 'month', 'day', 'hour', 'minute', 'second']) {
			if (!this.settings.unitsDisplay.includes(unit)) continue;
			if (unit === 'minute' && !this.settings.showMinutes) continue;
			if (unit === 'second' && !this.settings.showSeconds) continue;

			const val = breakdown[unit];
			if (val <= 0) continue;
			result.push(this.settings.shortenedForm ? `${val}${unit[0]}` : `${val} ${unit}${val !== 1 ? 's' : ''}`);
		}
		if (result.length === 0) result.push(this.settings.shortenedForm ? '0s' : '0 seconds');

		const text = result.join(this.settings.separator ? this.settings.separator + ' ' : ' ');
		const suffix = mode === 'LEFT' ? this.settings.leftSuffix : this.settings.passedSuffix;
		return suffix ? `${text} ${suffix}` : text;
	}

	getCalendarBreakdown(start, end) {
		const breakdown = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
		let cursor = new Date(start);
		const enabled = {
			year: this.settings.unitsDisplay.includes('year'),
			month: this.settings.unitsDisplay.includes('month'),
			day: this.settings.unitsDisplay.includes('day'),
			hour: this.settings.unitsDisplay.includes('hour'),
			minute: this.settings.unitsDisplay.includes('minute') && this.settings.showMinutes,
			second: this.settings.unitsDisplay.includes('second') && this.settings.showSeconds,
		};

		for (const unit of ['year', 'month', 'day']) {
			if (!enabled[unit]) continue;
			const count = this.countWholeCalendarUnits(cursor, end, unit);
			breakdown[unit] = count;
			cursor = this.addCalendarUnits(cursor, unit, count);
		}

		let remaining = Math.max(0, end - cursor);
		for (const [unit, milliseconds] of [
			['hour', 60 * 60 * 1000],
			['minute', 60 * 1000],
			['second', 1000],
		]) {
			if (!enabled[unit]) continue;
			breakdown[unit] = Math.floor(remaining / milliseconds);
			remaining -= breakdown[unit] * milliseconds;
		}

		breakdown.remainderMs = Math.max(0, remaining);
		return breakdown;
	}

	countWholeCalendarUnits(start, end, unit) {
		let estimate;
		if (unit === 'year') {
			estimate = end.getFullYear() - start.getFullYear();
		} else if (unit === 'month') {
			estimate = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth();
		} else {
			estimate = Math.floor((Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / 86400000);
		}

		estimate = Math.max(0, estimate);
		while (estimate > 0 && this.addCalendarUnits(start, unit, estimate) > end) estimate--;
		while (this.addCalendarUnits(start, unit, estimate + 1) <= end) estimate++;
		return estimate;
	}

	addCalendarUnits(date, unit, amount) {
		const result = new Date(date);
		const originalDay = result.getDate();
		if (unit === 'day') {
			result.setDate(originalDay + amount);
			return result;
		}

		result.setDate(1);
		if (unit === 'year') result.setFullYear(result.getFullYear() + amount);
		if (unit === 'month') result.setMonth(result.getMonth() + amount);
		result.setDate(Math.min(originalDay, new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate()));
		return result;
	}

	async loadSettings() {
		this.settings = Object.assign(
			{
				dateFormat: 'DD/MM/YYYY',
				unitsDisplay: ['year', 'month', 'day', 'hour', 'minute', 'second'],
				showMinutes: true,
				showSeconds: true,
				shortenedForm: false,
				separator: ',',
				leftSuffix: 'left',
				passedSuffix: 'passed',
				expiredText: '⏰ Time Expired',
				notStartedText: '⏳ Not Started',
				dateOnlyEndOfDay: true,
				roundUpDays: false,
				livePreviewCountdown: false,
				highlight: false,
				timeZone: '',
			},
			await this.loadData()
		);
		if (this.settings.timeZone && !Intl.supportedValuesOf('timeZone').includes(this.settings.timeZone)) {
			this.settings.timeZone = '';
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);
		this.applyHighlight();
		this.setupEditorExtension();
	}
};

class InlineTimeSettingTab extends PluginSettingTab {
	constructor(app, plugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display() {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl('h2', { text: 'Inline Time Tags Settings' });

		new Setting(containerEl)
			.setName('Date Format')
			.setDesc('Used for inserted placeholders and to read day-month order in numeric dates. Year-first dates always work.')
			.addDropdown(dropdown =>
				dropdown
					.addOption('DD/MM/YYYY', 'DD/MM/YYYY')
					.addOption('MM/DD/YYYY', 'MM/DD/YYYY')
					.addOption('YYYY/MM/DD', 'YYYY/MM/DD')
					.addOption('YYYY-MM-DD', 'YYYY-MM-DD')
					.setValue(this.plugin.settings.dateFormat)
					.onChange(async (value) => {
						this.plugin.settings.dateFormat = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Time zone')
			.setDesc('Timer dates and times are read in this zone.')
			.addDropdown(dropdown => {
				dropdown.addOption('', `System (${Intl.DateTimeFormat().resolvedOptions().timeZone})`);
				for (const zone of Intl.supportedValuesOf('timeZone')) dropdown.addOption(zone, zone.replace(/_/g, ' '));
				dropdown.setValue(this.plugin.settings.timeZone)
					.onChange(async (value) => {
						this.plugin.settings.timeZone = value;
						await this.plugin.saveSettings();
						this.plugin.updateAllTimers();
					});
			});

		new Setting(containerEl)
			.setName('Date-only countdowns end at 11:59 PM')
			.setDesc('When a TIMELEFT date has no time, count down to the end of that date. TIMEPASSED dates still begin at midnight.')
			.addToggle(toggle =>
				toggle.setValue(this.plugin.settings.dateOnlyEndOfDay)
					.onChange(async (value) => {
						this.plugin.settings.dateOnlyEndOfDay = value;
						await this.plugin.saveSettings();
					}));

		new Setting(containerEl)
			.setName('Round up days')
			.setDesc('When days or a larger unit is the smallest displayed unit, round it up if any hidden time remains.')
			.addToggle(toggle =>
				toggle.setValue(this.plugin.settings.roundUpDays)
					.onChange(async (value) => {
						this.plugin.settings.roundUpDays = value;
						await this.plugin.saveSettings();
					}));

		new Setting(containerEl)
			.setName('Highlight timers')
			.addToggle(toggle =>
				toggle.setValue(this.plugin.settings.highlight)
					.onChange(async (value) => {
						this.plugin.settings.highlight = value;
						await this.plugin.saveSettings();
					}));

		const toggleUnit = (unit, label) => {
			new Setting(containerEl)
				.setName(`Show ${label}`)
				.addToggle(toggle =>
					toggle.setValue(this.plugin.settings.unitsDisplay.includes(unit))
						.onChange(async (value) => {
							const u = this.plugin.settings.unitsDisplay;
							if (value && !u.includes(unit)) u.push(unit);
							if (!value && u.includes(unit)) u.splice(u.indexOf(unit), 1);
							await this.plugin.saveSettings();
						}));
		};

		toggleUnit('year', 'Years');
		toggleUnit('month', 'Months');
		toggleUnit('day', 'Days');
		toggleUnit('hour', 'Hours');

		new Setting(containerEl)
			.setName('Show Minutes')
			.addToggle(toggle =>
				toggle.setValue(this.plugin.settings.showMinutes)
					.onChange(async (value) => {
						this.plugin.settings.showMinutes = value;
						await this.plugin.saveSettings();
					}));

		new Setting(containerEl)
			.setName('Show Seconds')
			.addToggle(toggle =>
				toggle.setValue(this.plugin.settings.showSeconds)
					.onChange(async (value) => {
						this.plugin.settings.showSeconds = value;
						await this.plugin.saveSettings();
					}));

		new Setting(containerEl)
			.setName('Shortened Format')
			.addToggle(toggle =>
				toggle.setValue(this.plugin.settings.shortenedForm)
					.onChange(async (value) => {
						this.plugin.settings.shortenedForm = value;
						await this.plugin.saveSettings();
					}));

		new Setting(containerEl)
			.setName('Units Separator')
			.addText(text =>
				text.setPlaceholder(',')
					.setValue(this.plugin.settings.separator)
					.onChange(async (value) => {
						this.plugin.settings.separator = value;
						await this.plugin.saveSettings();
					}));

		new Setting(containerEl)
			.setName('Left suffix')
			.addText(text =>
				text.setPlaceholder('None')
					.setValue(this.plugin.settings.leftSuffix)
					.onChange(async (value) => {
						this.plugin.settings.leftSuffix = value.trim();
						await this.plugin.saveSettings();
					}));

		new Setting(containerEl)
			.setName('Passed suffix')
			.addText(text =>
				text.setPlaceholder('None')
					.setValue(this.plugin.settings.passedSuffix)
					.onChange(async (value) => {
						this.plugin.settings.passedSuffix = value.trim();
						await this.plugin.saveSettings();
					}));

		new Setting(containerEl)
			.setName('Time Expired Text')
			.addText(text =>
				text.setPlaceholder('⏰ Time Expired')
					.setValue(this.plugin.settings.expiredText)
					.onChange(async (value) => {
						this.plugin.settings.expiredText = value.trim() || '⏰ Time Expired';
						await this.plugin.saveSettings();
					}));

		new Setting(containerEl)
			.setName('Not Started Text')
			.setDesc('Text shown when a count-up date is still in the future.')
			.addText(text =>
				text.setPlaceholder('⏳ Not Started')
					.setValue(this.plugin.settings.notStartedText)
					.onChange(async (value) => {
						this.plugin.settings.notStartedText = value.trim() || '⏳ Not Started';
						await this.plugin.saveSettings();
					}));

		new Setting(containerEl)
			.setName('Live Preview Countdown')
			.setDesc('Show rendered timers in Live Preview mode. When your cursor touches a timer, the raw syntax is shown for editing.')
			.addToggle(toggle =>
				toggle.setValue(this.plugin.settings.livePreviewCountdown)
					.onChange(async (value) => {
						this.plugin.settings.livePreviewCountdown = value;
						await this.plugin.saveSettings();
					}));
	}
}
