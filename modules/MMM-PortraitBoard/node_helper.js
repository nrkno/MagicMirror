const NodeHelper = require("node_helper");

const ENTUR_URL = "https://api.entur.io/journey-planner/v3/graphql";

module.exports = NodeHelper.create({
	start() {
		this.timers = {};
		this.trainTimers = {};
	},

	socketNotificationReceived(notification, payload) {
		if (notification === "PORTRAIT_CONNECTIVITY_START") {
			this.startConnectivity(payload);
		} else if (notification === "PORTRAIT_WEATHER_START") {
			clearTimeout(this.timers[payload.identifier]);
			this.fetchWeather(payload);
		} else if (notification === "PORTRAIT_TRAINS_START") {
			clearTimeout(this.trainTimers[payload.identifier]);
			this.fetchTrains(payload);
		}
	},

	async fetchTrains(config) {
		const query = `{
			stopPlace(id: "NSR:StopPlace:59872") {
				estimatedCalls(timeRange: 72100, numberOfDepartures: 50, filters: [{ select: { lines: ["VYG:Line:RE11", "VYG:Line:RX11"] } }]) {
					aimedDepartureTime
					expectedDepartureTime
					cancellation
					destinationDisplay { frontText }
					serviceJourney { journeyPattern { line { publicCode } } }
				}
			}
		}`;
		try {
			const response = await fetch(ENTUR_URL, {
				method: "POST",
				headers: { "Content-Type": "application/json", "ET-Client-Name": "nrkno-magicmirror" },
				body: JSON.stringify({ query })
			});
			if (!response.ok) throw new Error(`Entur returned HTTP ${response.status}`);
			const result = await response.json();
			if (result.errors || !result.data?.stopPlace) throw new Error(JSON.stringify(result.errors || "Oslo S not found"));
			const trains = result.data.stopPlace.estimatedCalls
				.filter((call) => !call.cancellation && ["RE11", "RX11"].includes(call.serviceJourney?.journeyPattern?.line?.publicCode))
				.map((call) => ({
					line: call.serviceJourney.journeyPattern.line.publicCode,
					destination: call.destinationDisplay?.frontText || "–",
					scheduledTime: call.aimedDepartureTime,
					expectedTime: call.expectedDepartureTime
				}));
			this.sendSocketNotification("PORTRAIT_TRAINS", { identifier: config.identifier, trains });
		} catch (error) {
			console.error("[MMM-PortraitBoard] Entur trains:", error.message);
		}
		this.trainTimers[config.identifier] = setTimeout(() => this.fetchTrains(config), Math.max(30 * 1000, config.updateInterval));
	},

	// One shared check for all connected browsers; a new browser just gets the current state.
	startConnectivity(config) {
		if (this.connectivity) {
			this.sendSocketNotification("PORTRAIT_CONNECTIVITY", { online: this.connectivity.online });
			return;
		}
		this.connectivity = { online: true, failures: 0 };
		this.checkConnectivity(config);
	},

	async checkConnectivity(config) {
		let reachable = false;
		try {
			// Any HTTP response, even an error status, proves the internet is reachable.
			await fetch(config.url, { method: "HEAD", signal: AbortSignal.timeout(10 * 1000) });
			reachable = true;
		} catch {
			reachable = false;
		}

		const state = this.connectivity;
		state.failures = reachable ? 0 : state.failures + 1;
		// Go offline only after several failures in a row, but come back on the first success.
		const online = reachable || (state.online && state.failures < config.failuresBeforeOffline);
		if (online !== state.online) {
			state.online = online;
			console.log(`[MMM-PortraitBoard] Connection ${online ? "restored" : "lost"}`);
			this.sendSocketNotification("PORTRAIT_CONNECTIVITY", { online });
		}
		setTimeout(() => this.checkConnectivity(config), config.interval);
	},

	async fetchWeather(config) {
		// After a success, wait the normal interval. After a failure (e.g. network not up yet at boot), retry soon.
		let delay = Math.max(10 * 60 * 1000, config.updateInterval);
		try {
			const url = new URL("https://api.met.no/weatherapi/locationforecast/2.0/compact");
			url.searchParams.set("lat", config.lat);
			url.searchParams.set("lon", config.lon);
			const response = await fetch(url, { headers: { "User-Agent": "MagicMirror-Oslo-Edition/1.0 (https://github.com/nrkno/MagicMirror)" } });
			if (!response.ok) throw new Error(`Yr returned HTTP ${response.status}`);
			const data = await response.json();
			const series = data.properties.timeseries;
			const current = series[0];
			const symbol = current.data.next_1_hours?.summary?.symbol_code || current.data.next_6_hours?.summary?.symbol_code || "";
			const next = series.find((point) => new Date(point.time) > Date.now() + 3 * 60 * 60 * 1000);
			const nextSymbol = next?.data.next_1_hours?.summary?.symbol_code || "";
			const rainy = /rain|sleet|snow|showers/.test(symbol);
			const laterRain = /rain|sleet|snow|showers/.test(nextSymbol);
			this.sendSocketNotification("PORTRAIT_WEATHER", {
				identifier: config.identifier,
				weather: {
					temperature: current.data.instant.details.air_temperature,
					symbol: rainy ? "☂" : /clearsky|fair/.test(symbol) ? "☀" : "☁",
					summary: rainy ? "Nedbør nå" : laterRain ? "Nedbør senere i dag" : "Opphold utover dagen",
					homeSummary: rainy ? "Nedbør på vei hjem" : "Opphold på vei hjem"
				}
			});
		} catch (error) {
			console.error("[MMM-PortraitBoard] Yr:", error.message, "- retrying in 1 min");
			delay = 60 * 1000;
		}
		this.timers[config.identifier] = setTimeout(() => this.fetchWeather(config), delay);
	}
});
