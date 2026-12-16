const { Plugin, PluginSettingTab, Setting, Notice, requestUrl } = require("obsidian");

const API = "https://api.porssisahko.net/v2/latest-prices.json";
const DEFAULTS = { hours: 3, refreshMinutes: 15, cheapThreshold: 5, expensiveThreshold: 15 };

function fmt(v) { return (Math.round(v * 10) / 10).toFixed(1).replace(".", ","); }
function hhmm(d) { return d.toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit" }); }

module.exports = class FiSpotPrice extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.prices = [];
    this.status = this.addStatusBarItem();
    this.status.setText("⚡ …");
    this.addSettingTab(new SpotSettings(this.app, this));

    this.addCommand({
      id: "insert-cheapest-hours",
      name: "Insert cheapest hours (next 24 h)",
      editorCallback: async (editor) => {
        await this.refresh();
        const text = this.cheapestBlock();
        if (!text) return new Notice("No price data available");
        editor.replaceSelection(text);
      },
    });
    this.addCommand({
      id: "insert-current-price",
      name: "Insert current price",
      editorCallback: async (editor) => {
        await this.refresh();
        const p = this.current();
        if (!p) return new Notice("No price data available");
        editor.replaceSelection(`${fmt(p.price)} c/kWh`);
      },
    });
    this.addCommand({ id: "refresh", name: "Refresh price", callback: () => this.refresh(true) });

    this.refresh();
    this.registerInterval(window.setInterval(() => this.refresh(), this.settings.refreshMinutes * 60 * 1000));
  }

  async refresh(notify) {
    try {
      const r = await requestUrl({ url: API });
      this.prices = r.json.prices
        .map((p) => ({ price: p.price, s: new Date(p.startDate).getTime(), e: new Date(p.endDate).getTime() }))
        .sort((a, b) => a.s - b.s);
      if (notify) new Notice("Spot price updated");
    } catch (e) {
      console.error("fi-spot-price", e);
      if (notify) new Notice("Could not fetch prices");
    }
    this.render();
  }

  current() {
    const now = Date.now();
    return this.prices.find((p) => p.s <= now && now <= p.e);
  }

  render() {
    const p = this.current();
    if (!p) return this.status.setText("⚡ n/a");
    const icon = p.price <= this.settings.cheapThreshold ? "🟢" : p.price >= this.settings.expensiveThreshold ? "🔴" : "🟡";
    this.status.setText(`${icon} ${fmt(p.price)} c/kWh`);
    this.status.setAttr("aria-label", "Finnish spot price incl. VAT, source: porssisahko.net");
  }

  // hourly averages for upcoming hours, cheapest N
  cheapestBlock() {
    const now = Date.now();
    const upcoming = this.prices.filter((p) => p.e >= now && p.s < now + 24 * 3600 * 1000);
    const byHour = new Map();
    for (const p of upcoming) {
      const h = Math.floor(p.s / 3600000);
      const o = byHour.get(h) || { sum: 0, n: 0 };
      o.sum += p.price; o.n++;
      byHour.set(h, o);
    }
    const rows = [...byHour.entries()]
      .filter(([, o]) => o.n >= 1)
      .map(([h, o]) => ({ start: new Date(h * 3600000), avg: o.sum / o.n }))
      .sort((a, b) => a.avg - b.avg)
      .slice(0, this.settings.hours)
      .sort((a, b) => a.start - b.start);
    if (!rows.length) return "";
    const lines = rows.map((r) => `- ${r.start.toLocaleDateString("fi-FI")} ${hhmm(r.start)}–${hhmm(new Date(+r.start + 3600000))}: ${fmt(r.avg)} c/kWh`);
    return `Cheapest hours:\n${lines.join("\n")}\n`;
  }
};

class SpotSettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    const num = (name, desc, key) =>
      new Setting(containerEl).setName(name).setDesc(desc).addText((t) =>
        t.setValue(String(this.plugin.settings[key])).onChange(async (v) => {
          const n = parseFloat(v.replace(",", "."));
          if (!isNaN(n) && n >= 0) { this.plugin.settings[key] = n; await this.plugin.saveData(this.plugin.settings); this.plugin.render(); }
        }));
    num("Cheapest hours to list", "How many hours the insert command lists.", "hours");
    num("Cheap threshold (c/kWh)", "At or below this the status bar shows green.", "cheapThreshold");
    num("Expensive threshold (c/kWh)", "At or above this the status bar shows red.", "expensiveThreshold");
    containerEl.createEl("p", { text: "Prices from porssisahko.net (incl. VAT). Restart Obsidian to apply a new refresh interval." });
  }
}
