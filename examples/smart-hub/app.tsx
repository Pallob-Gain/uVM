// uVM original Smart Hub showcase, inspired by LVGL's Smart Hub demo.
// No LVGL source or artwork is included. Project license not yet selected.
import { View, Text, Button, Image, Progress, state } from '@uvm/ui';
import evIcon from './assets/ev.png';
import homeIcon from './assets/home.png';
import energyIcon from './assets/energy.png';
import climateIcon from './assets/climate.png';
import weatherIcon from './assets/weather.png';
import todayChart from './assets/today.png';
import weekChart from './assets/week.png';

export function App() {
	const page = state(0);
	const charging = state(false);
	const battery = state(62);
	const sessionMinutes = state(0);
	const deliveredWh = state(0);
	const lights = state(true);
	const locked = state(true);
	const music = state(false);
	const temperature = state(225);
	const eco = state(true);
	const period = state(0);
	return (
		<View style={{ width: 800, height: 480, padding: 20, gap: 12, backgroundColor: '#17110f', color: '#fff5eb' }}>
			<View style={{ width: 760, height: 32, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
				<Image source={homeIcon} style={{ width: 24, height: 24 }} />
				<Text style={{ width: 160, fontSize: 18, fontWeight: 'bold' }}>H E A R T H</Text>
				<Text style={{ width: 152, fontSize: 11, color: '#e99873' }}>{page.value === 0 ? 'SMART HUB' : page.value === 1 ? 'EV CHARGING' : page.value === 2 ? 'SMART HOME' : page.value === 3 ? 'SMART METER' : 'CLIMATE CONTROL'}</Text>
				<View style={{ width: 70, height: 1 }} />
				<Text style={{ width: 170, fontSize: 11, color: '#baa99d', textAlign: 'right' }}>WEDNESDAY, 1 AUGUST</Text>
				<Text style={{ width: 124, fontSize: 11, color: '#91d7ba', textAlign: 'right' }}>● Connected</Text>
			</View>
			<View style={{ width: 760, height: 364 }}>
				<View visible={page.value === 0} style={{ width: 760, height: 364, gap: 14 }}>
					<View style={{ width: 760, height: 164, flexDirection: 'row', alignItems: 'center', gap: 24, padding: 20, borderRadius: 18, backgroundColor: '#30221c' }}>
						<View style={{ width: 344, gap: 5 }}>
							<Text style={{ fontSize: 12, color: '#d1b7a6' }}>A LITTLE MORE COMFORT. A LITTLE LESS ENERGY.</Text>
							<Text style={{ fontSize: 58 }}>09:37</Text>
							<Text style={{ fontSize: 15, color: '#e99873' }}>Good morning. Your home is in balance.</Text>
						</View>
						<Image source={weatherIcon} style={{ width: 72, height: 72 }} />
						<View style={{ width: 106, gap: 3 }}>
							<Text style={{ fontSize: 44 }}>16°</Text>
							<Text style={{ fontSize: 12, color: '#c9b3a5' }}>Partly cloudy</Text>
							<Text style={{ fontSize: 11, color: '#9b8576' }}>H: 19°   L: 10°</Text>
						</View>
						<View style={{ width: 126, gap: 7 }}>
							<Text style={{ fontSize: 11, color: '#c9b3a5' }}>SOLAR NOW</Text>
							<Text style={{ fontSize: 27, color: '#91d7ba' }}>3.4 kW</Text>
							<Text style={{ fontSize: 11, color: '#c9b3a5' }}>Powering your day</Text>
						</View>
					</View>
					<View style={{ width: 760, flexDirection: 'row', gap: 12 }}>
						<View style={{ width: 181, height: 172, padding: 14, gap: 7, borderRadius: 14, backgroundColor: '#47291f' }}>
							<Image source={evIcon} style={{ width: 32, height: 32 }} />
							<Text style={{ fontSize: 18, fontWeight: 'bold' }}>EV charging</Text>
							<Text style={{ fontSize: 12, color: '#dcb6a0' }}>{battery.value}% · {charging.value ? 'Charging' : 'Ready to plug in'}</Text>
							<Button onClick={() => page.value = 1} style={{ width: 153, height: 33, fontSize: 12, padding: 5, borderRadius: 9, backgroundColor: '#70402b', color: '#fff5eb' }}>Manage charging →</Button>
						</View>
						<View style={{ width: 181, height: 172, padding: 14, gap: 7, borderRadius: 14, backgroundColor: '#3d3026' }}>
							<Image source={homeIcon} style={{ width: 32, height: 32 }} />
							<Text style={{ fontSize: 18, fontWeight: 'bold' }}>Smart home</Text>
							<Text style={{ fontSize: 12, color: '#cfc1ae' }}>{locked.value ? 'Door locked' : 'Door unlocked'} · {lights.value ? 'Lights on' : 'Lights off'}</Text>
							<Button onClick={() => page.value = 2} style={{ width: 153, height: 33, fontSize: 12, padding: 5, borderRadius: 9, backgroundColor: '#5d4a36', color: '#fff5eb' }}>Your devices →</Button>
						</View>
						<View style={{ width: 181, height: 172, padding: 14, gap: 7, borderRadius: 14, backgroundColor: '#253c34' }}>
							<Image source={energyIcon} style={{ width: 32, height: 32 }} />
							<Text style={{ fontSize: 18, fontWeight: 'bold' }}>Smart meter</Text>
							<Text style={{ fontSize: 12, color: '#a7c9b9' }}>73% self-powered today</Text>
							<Button onClick={() => page.value = 3} style={{ width: 153, height: 33, fontSize: 12, padding: 5, borderRadius: 9, backgroundColor: '#365c4b', color: '#fff5eb' }}>Energy insights →</Button>
						</View>
						<View style={{ width: 181, height: 172, padding: 14, gap: 7, borderRadius: 14, backgroundColor: '#3b2e43' }}>
							<Image source={climateIcon} style={{ width: 32, height: 32 }} />
							<Text style={{ fontSize: 18, fontWeight: 'bold' }}>Climate</Text>
							<Text style={{ fontSize: 12, color: '#c8b6d0' }}>{temperature.value / 10}° inside · {eco.value ? 'Eco mode' : 'Comfort mode'}</Text>
							<Button onClick={() => page.value = 4} style={{ width: 153, height: 33, fontSize: 12, padding: 5, borderRadius: 9, backgroundColor: '#604568', color: '#fff5eb' }}>Find your comfort →</Button>
						</View>
					</View>
				</View>
				<View visible={page.value === 1} style={{ width: 760, height: 364, gap: 12 }}>
					<View style={{ width: 760, height: 42, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
						<Button onClick={() => page.value = 0} style={{ width: 100, height: 32, fontSize: 12, borderRadius: 9, backgroundColor: '#342720' }}>← Overview</Button>
						<Text style={{ fontSize: 28 }}>EV charging</Text>
						<Text style={{ fontSize: 12, color: '#baa99d' }}>A full battery. A lighter footprint.</Text>
					</View>
					<View style={{ width: 760, flexDirection: 'row', gap: 14 }}>
						<View style={{ width: 220, height: 296, padding: 18, borderRadius: 16, gap: 10, backgroundColor: '#30221c' }}>
							<Text style={{ fontSize: 11, color: '#d2b6a2' }}>YOUR ELECTRIC DRIVE</Text>
							<Image source={evIcon} style={{ width: 48, height: 48 }} />
							<Text style={{ fontSize: 34 }}>{battery.value * 4} km</Text>
							<Text style={{ fontSize: 12, color: '#baa99d' }}>Estimated range</Text>
							<Text style={{ fontSize: 24, color: '#91d7ba' }}>$244 saved</Text>
							<Text style={{ fontSize: 12, color: '#baa99d' }}>Compared with fuel this month</Text>
							<Text style={{ fontSize: 12, color: '#d2b6a2' }}>Home charger · 7.2 kW</Text>
						</View>
						<View style={{ width: 306, height: 296, padding: 16, borderRadius: 16, gap: 10, alignItems: 'center', backgroundColor: '#68438b' }}>
							<Text style={{ fontSize: 14, fontWeight: 'bold' }}>{charging.value ? 'Charging your next adventure' : battery.value === 100 ? 'Ready for the road' : 'Ready when you are'}</Text>
							<Progress value={battery.value} variant="ring" style={{ width: 138, height: 138, color: '#f0d5ff', backgroundColor: '#8c62ad' }} />
							<Button onClick={() => {
								if (battery.value < 100) charging.value = !charging.value;
								console.log(charging.value ? 'Charging started' : 'Charging paused or complete');
							}} style={{ width: 250, height: 35, fontSize: 13, fontWeight: 'bold', borderRadius: 10, backgroundColor: '#eedbff', color: '#4e3167' }}>{charging.value ? 'Pause charging' : battery.value === 100 ? 'Fully charged' : 'Start charging'}</Button>
							<Text style={{ fontSize: 11, color: '#ddc4ed' }}>Battery state is retained between screens</Text>
						</View>
						<View style={{ width: 206, height: 296, padding: 16, borderRadius: 16, gap: 10, backgroundColor: '#34262c' }}>
							<Text style={{ fontSize: 11, color: '#d4b6c6' }}>THIS SESSION</Text>
							<Text style={{ fontSize: 28 }}>{deliveredWh.value / 1000} kWh</Text>
							<Text style={{ fontSize: 12, color: '#baa99d' }}>Energy delivered</Text>
							<Text style={{ fontSize: 25 }}>{sessionMinutes.value} min</Text>
							<Text style={{ fontSize: 12, color: '#baa99d' }}>Simulated charging time</Text>
							<Button onClick={() => {
								if (charging.value && battery.value < 100) {
									battery.value = battery.value + 5;
									if (battery.value >= 100) { battery.value = 100; charging.value = false; }
									deliveredWh.value += 1800;
									sessionMinutes.value += 15;
									console.log('Advanced charging by 15 simulated minutes');
								} else { console.log('Start charging before advancing the demo'); }
							}} style={{ width: 174, height: 35, fontSize: 12, borderRadius: 10, backgroundColor: '#654354' }}>Advance 15 min →</Button>
							<Text style={{ fontSize: 11, color: '#d4b6c6' }}>You control the demo clock</Text>
						</View>
					</View>
				</View>
				<View visible={page.value === 2} style={{ width: 760, height: 364, gap: 12 }}>
					<View style={{ width: 760, height: 42, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
						<Button onClick={() => page.value = 0} style={{ width: 100, height: 32, fontSize: 12, borderRadius: 9, backgroundColor: '#342720' }}>← Overview</Button>
						<Text style={{ fontSize: 28 }}>Your home, connected</Text>
					</View>
					<View style={{ width: 760, flexDirection: 'row', gap: 12 }}>
						<View style={{ width: 181, height: 280, padding: 16, borderRadius: 16, gap: 13, backgroundColor: '#28594b' }}>
							<Image source={climateIcon} style={{ width: 36, height: 36 }} />
							<Text style={{ fontSize: 16, fontWeight: 'bold' }}>Living room</Text>
							<Text style={{ fontSize: 38 }}>{temperature.value / 10}°</Text>
							<Text style={{ fontSize: 12, color: '#acd8c7' }}>{eco.value ? 'Eco heating is active' : 'Comfort mode is active'}</Text>
							<Text style={{ fontSize: 12, color: '#acd8c7' }}>16° outdoors</Text>
							<Button onClick={() => page.value = 4} style={{ width: 149, height: 34, fontSize: 12, borderRadius: 9, backgroundColor: '#3e8169' }}>Adjust climate →</Button>
						</View>
						<View style={{ width: 181, height: 280, padding: 16, borderRadius: 16, gap: 13, backgroundColor: '#594323' }}>
							<Image source={energyIcon} style={{ width: 36, height: 36 }} />
							<Text style={{ fontSize: 16, fontWeight: 'bold' }}>Ambient lights</Text>
							<Text style={{ fontSize: 38 }}>{lights.value ? 'On' : 'Off'}</Text>
							<Text style={{ fontSize: 12, color: '#decca6' }}>A warmer welcome</Text>
							<Text style={{ fontSize: 12, color: '#decca6' }}>{lights.value ? '3 rooms illuminated' : 'All rooms switched off'}</Text>
							<Button onClick={() => { lights.value = !lights.value; console.log('Lights', lights.value); }} style={{ width: 149, height: 34, fontSize: 12, borderRadius: 9, backgroundColor: '#8b6935' }}>{lights.value ? 'Turn lights off' : 'Turn lights on'}</Button>
						</View>
						<View style={{ width: 181, height: 280, padding: 16, borderRadius: 16, gap: 13, backgroundColor: '#49302b' }}>
							<Image source={homeIcon} style={{ width: 36, height: 36 }} />
							<Text style={{ fontSize: 16, fontWeight: 'bold' }}>Front door</Text>
							<Text style={{ fontSize: 29 }}>{locked.value ? 'Locked' : 'Unlocked'}</Text>
							<Text style={{ fontSize: 12, color: '#d8b4a6' }}>A little peace of mind</Text>
							<Text style={{ fontSize: 12, color: '#d8b4a6' }}>{locked.value ? 'Your home is secure' : 'Ready to welcome you'}</Text>
							<Button onClick={() => { locked.value = !locked.value; console.log('Door locked', locked.value); }} style={{ width: 149, height: 34, fontSize: 12, borderRadius: 9, backgroundColor: '#76473a' }}>{locked.value ? 'Unlock door' : 'Lock door'}</Button>
						</View>
						<View style={{ width: 181, height: 280, padding: 16, borderRadius: 16, gap: 13, backgroundColor: '#3b304d' }}>
							<Text style={{ fontSize: 32, color: '#e4ccf4' }}>♫</Text>
							<Text style={{ fontSize: 16, fontWeight: 'bold' }}>Evening radio</Text>
							<Text style={{ fontSize: 28 }}>{music.value ? 'Playing' : 'Paused'}</Text>
							<Text style={{ fontSize: 12, color: '#c9b6dc' }}>Slow mornings</Text>
							<Text style={{ fontSize: 12, color: '#c9b6dc' }}>A simulated music control</Text>
							<Button onClick={() => { music.value = !music.value; console.log('Music control', music.value); }} style={{ width: 149, height: 34, fontSize: 12, borderRadius: 9, backgroundColor: '#634b7e' }}>{music.value ? 'Pause music' : 'Play music'}</Button>
						</View>
					</View>
				</View>
				<View visible={page.value === 3} style={{ width: 760, height: 364, gap: 12 }}>
					<View style={{ width: 760, height: 42, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
						<Button onClick={() => page.value = 0} style={{ width: 100, height: 32, fontSize: 12, borderRadius: 9, backgroundColor: '#342720' }}>← Overview</Button>
						<Text style={{ fontSize: 28 }}>Energy, in balance</Text>
						<Button onClick={() => period.value = 0} style={{ width: 72, height: 30, fontSize: 12, borderRadius: 9, backgroundColor: '#365c4b' }}>Today</Button>
						<Button onClick={() => period.value = 1} style={{ width: 82, height: 30, fontSize: 12, borderRadius: 9, backgroundColor: '#365c4b' }}>This week</Button>
					</View>
					<View style={{ width: 760, flexDirection: 'row', gap: 14 }}>
						<View style={{ width: 224, height: 296, padding: 18, borderRadius: 16, gap: 10, backgroundColor: '#273c33' }}>
							<Text style={{ fontSize: 12, color: '#b5d0bf' }}>SELF-POWERED</Text>
							<Text style={{ fontSize: 40, color: '#a1e1bd' }}>{period.value === 0 ? '73%' : '68%'}</Text>
							<Progress value={period.value === 0 ? 73 : 68} style={{ width: 188, height: 10, color: '#9ce0b8', backgroundColor: '#456453' }} />
							<Text style={{ fontSize: 12, color: '#b5d0bf' }}>Solar energy used at home</Text>
							<Text style={{ fontSize: 30 }}>{period.value === 0 ? '12.56' : '90.28'} kWh</Text>
							<Text style={{ fontSize: 12, color: '#b5d0bf' }}>{period.value === 0 ? 'Produced today' : 'Produced this week'}</Text>
							<Text style={{ fontSize: 12, color: '#91d7ba' }}>Less from the grid. More from you.</Text>
						</View>
						<View style={{ width: 522, height: 296, padding: 18, borderRadius: 16, gap: 8, backgroundColor: '#302722' }}>
							<Text style={{ fontSize: 17, fontWeight: 'bold' }}>{period.value === 0 ? 'Today’s energy flow' : 'This week’s energy flow'}</Text>
							<Text style={{ fontSize: 11, color: '#baa99d' }}>GREEN: SOLAR SURPLUS     CORAL: GRID IMPORT</Text>
							<View visible={period.value === 0}><Image source={todayChart} style={{ width: 486, height: 118 }} /></View>
							<View visible={period.value === 1}><Image source={weekChart} style={{ width: 486, height: 118 }} /></View>
							<Text style={{ fontSize: 11, color: '#baa99d' }}>{period.value === 0 ? '00:00                         12:00                         24:00' : 'MON        TUE        WED        THU        FRI        SAT        SUN'}</Text>
							<View style={{ flexDirection: 'row', gap: 28 }}>
								<View style={{ width: 226, gap: 3 }}><Text style={{ fontSize: 12, color: '#baa99d' }}>Home consumption</Text><Text style={{ fontSize: 23 }}>{period.value === 0 ? '8.4 kWh' : '62.3 kWh'}</Text></View>
								<View style={{ width: 210, gap: 3 }}><Text style={{ fontSize: 12, color: '#baa99d' }}>Energy cost</Text><Text style={{ fontSize: 23, color: '#e99873' }}>{period.value === 0 ? '$2.84' : '$18.72'}</Text></View>
							</View>
						</View>
					</View>
				</View>
				<View visible={page.value === 4} style={{ width: 760, height: 364, gap: 12 }}>
					<View style={{ width: 760, height: 42, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
						<Button onClick={() => page.value = 0} style={{ width: 100, height: 32, fontSize: 12, borderRadius: 9, backgroundColor: '#342720' }}>← Overview</Button>
						<Text style={{ fontSize: 28 }}>Make yourself comfortable</Text>
					</View>
					<View style={{ width: 760, flexDirection: 'row', gap: 14 }}>
						<View style={{ width: 430, height: 296, padding: 22, borderRadius: 18, gap: 12, alignItems: 'center', backgroundColor: '#344c40' }}>
							<Text style={{ fontSize: 12, color: '#b5d0bf' }}>LIVING ROOM · TARGET TEMPERATURE</Text>
							<View style={{ flexDirection: 'row', alignItems: 'center', gap: 22 }}>
								<Button onClick={() => { if (temperature.value > 180) temperature.value -= 5; }} style={{ width: 48, height: 48, fontSize: 25, borderRadius: 24, backgroundColor: '#4e715b' }}>−</Button>
								<Text style={{ width: 190, height: 90, fontSize: 64, textAlign: 'center' }}>{temperature.value / 10}°</Text>
								<Button onClick={() => { if (temperature.value < 280) temperature.value += 5; }} style={{ width: 48, height: 48, fontSize: 25, borderRadius: 24, backgroundColor: '#4e715b' }}>+</Button>
							</View>
							<Progress value={temperature.value - 180} style={{ width: 342, height: 10, color: '#bbde9b', backgroundColor: '#526b58' }} />
							<Text style={{ fontSize: 12, color: '#b5d0bf' }}>18°                         COMFORT RANGE                         28°</Text>
							<Text style={{ fontSize: 15 }}>{eco.value ? 'Gentle warmth. Thoughtful energy use.' : 'Your comfort comes first.'}</Text>
							<Text style={{ fontSize: 11, color: '#b5d0bf' }}>Adjusts in 0.5° steps</Text>
						</View>
						<View style={{ width: 316, height: 296, padding: 20, borderRadius: 18, gap: 14, backgroundColor: '#342a3e' }}>
							<Image source={climateIcon} style={{ width: 42, height: 42 }} />
							<Text style={{ fontSize: 23 }}>{eco.value ? 'Eco mode enabled' : 'Comfort mode enabled'}</Text>
							<Text style={{ fontSize: 12, color: '#c8b6d0' }}>Make the room feel right for you.</Text>
							<Text style={{ fontSize: 12, color: '#c8b6d0' }}>Outside: 16° · Humidity: 42%</Text>
							<Button onClick={() => { eco.value = !eco.value; console.log('Eco mode', eco.value); }} style={{ width: 276, height: 38, fontSize: 13, fontWeight: 'bold', borderRadius: 11, backgroundColor: '#684f80' }}>{eco.value ? 'Switch to comfort mode' : 'Switch to eco mode'}</Button>
						</View>
					</View>
				</View>
			</View>
			<View style={{ width: 760, height: 20, flexDirection: 'row', gap: 10, alignItems: 'center' }}>
				<Text style={{ width: 160, fontSize: 10, color: '#d3976d' }}>● DEMO HOME</Text>
				<Text style={{ width: 240, fontSize: 10, color: '#9d897c' }}>{charging.value ? 'Vehicle charging · solar available' : locked.value ? 'All systems ready · door secured' : 'Front door is unlocked'}</Text>
				<View style={{ width: 70, height: 1 }} />
				<Text style={{ width: 260, fontSize: 10, color: '#9d897c', textAlign: 'right' }}>Simulated readings · explore at your pace</Text>
			</View>
		</View>
	);
}
