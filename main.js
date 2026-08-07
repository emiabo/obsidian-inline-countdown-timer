const { Plugin, PluginSettingTab, Setting } = require('obsidian');
const { ViewPlugin, Decoration, WidgetType } = require('@codemirror/view');
const { RangeSetBuilder } = require('@codemirror/state');

const MONTHS = {
	january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
	july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
};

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
		const span = document.createElement('span');
		span.className = 'inline-time-timer';
		span.setAttribute('data-time', JSON.stringify(this.data));
		span.textContent = this.plugin.getTimeText(this.data);
		return span;
	}

	ignoreEvent() { return false; }
}

module.exports = class InlineTimePlugin extends Plugin {
	tickInterval = null;
	editorExtensions = [];

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new InlineTimeSettingTab(this.app, this));

		this.addCommand({
			id: 'insert-countdown-block',
			name: 'Insert countdown block',
			editorCallback: (editor) => {
				this.insertTimerBlock(editor, 'TIMELEFT');
			},
		});

		this.addCommand({
			id: 'insert-count-up-block',
			name: 'Insert count-up block',
			editorCallback: (editor) => {
				this.insertTimerBlock(editor, 'TIMEPASSED');
			},
		});

		this.registerMarkdownPostProcessor((element) => {
			this.processTimeTags(element);
		});

		this.tickInterval = setInterval(() => {
			this.updateAllTimers();
		}, 1000);

		this.registerEditorExtension(this.editorExtensions);
		this.setupEditorExtension();
	}

	onunload() {
		clearInterval(this.tickInterval);
	}

	insertTimerBlock(editor, mode) {
		const tag = `[!${mode}, START: ]`;
		editor.replaceSelection(tag);

		// Leave the cursor before the closing bracket so the date can be entered immediately.
		const cursor = editor.getCursor();
		editor.setCursor({ line: cursor.line, ch: cursor.ch - 1 });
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
				const regex = /\[!TIME(LEFT|PASSED),\s*START:\s*([^\]]+)\]/gi;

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

						const data = plugin.parseTimerData(match[1], match[2].trim());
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

	parseTimerData(mode, dateTimeStr) {
		const written = this.parseMonthNameDate(mode, dateTimeStr);
		if (written) return written;

		const numeric = dateTimeStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(.+))?$/);
		if (numeric) {
			const [_, A, B, Y, T] = numeric;
			const day = this.settings.dateFormat === 'DD/MM/YYYY' ? +A : +B;
			const month = this.settings.dateFormat === 'DD/MM/YYYY' ? +B : +A;
			return this.buildTimerData(mode, +Y, month, day, T);
		}

		return null;
	}

	buildTimerData(mode, year, month, day, timeStr) {
		if (!this.isValidDate(year, month, day)) return null;
		const hasExplicitTime = Boolean(timeStr && timeStr.trim());
		const time = hasExplicitTime
			? this.parseTime(timeStr)
			: mode === 'LEFT' && this.settings.dateOnlyEndOfDay
				? { hour: 23, minute: 59 }
				: { hour: 0, minute: 0 };
		if (!time) return null;
		return { mode, year, month, day, hour: time.hour, minute: time.minute, hasExplicitTime };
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
		const regex = /\[!TIME(LEFT|PASSED),\s*START:\s*([^\]]+)\]/gi;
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
				const data = this.parseTimerData(match[1], match[2].trim());
				if (!data) continue;
				fragment.append(textNode.textContent.slice(lastIndex, match.index));
				const span = document.createElement('span');
				span.className = 'inline-time-timer';
				span.setAttribute('data-time', JSON.stringify(data));
				span.textContent = this.getTimeText(data);
				fragment.append(span);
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

	createTargetDate(data) {
		const time = data.hour == null ? this.parseTime(data.timeStr) : data;
		if (!time) return null;
		return new Date(data.year, data.month - 1, data.day, time.hour, time.minute, 0, 0);
	}

	updateAllTimers() {
		document.querySelectorAll('span.inline-time-timer').forEach(span => {
			const data = JSON.parse(span.getAttribute('data-time'));
			const text = this.getTimeText(data);
			span.textContent = text;
		});
	}

	getTimeText(data) {
		const { mode } = data;
		const dt = this.createTargetDate(data);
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

		return `${result.join(this.settings.separator ? this.settings.separator + ' ' : ' ')} ${mode === 'LEFT' ? this.settings.leftSuffix : this.settings.passedSuffix}`;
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
			},
			await this.loadData()
		);
	}

	async saveSettings() {
		await this.saveData(this.settings);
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
			.setDesc('Choose how dates are parsed: DD/MM/YYYY or MM/DD/YYYY')
			.addDropdown(dropdown =>
				dropdown
					.addOption('DD/MM/YYYY', 'DD/MM/YYYY')
					.addOption('MM/DD/YYYY', 'MM/DD/YYYY')
					.setValue(this.plugin.settings.dateFormat)
					.onChange(async (value) => {
						this.plugin.settings.dateFormat = value;
						await this.plugin.saveSettings();
					})
			);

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
				text.setPlaceholder('left')
					.setValue(this.plugin.settings.leftSuffix)
					.onChange(async (value) => {
						this.plugin.settings.leftSuffix = value.trim() || 'left';
						await this.plugin.saveSettings();
					}));

		new Setting(containerEl)
			.setName('Passed suffix')
			.addText(text =>
				text.setPlaceholder('passed')
					.setValue(this.plugin.settings.passedSuffix)
					.onChange(async (value) => {
						this.plugin.settings.passedSuffix = value.trim() || 'passed';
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
