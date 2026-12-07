// Munetios Help Center: Munetios Weather, Meals, Calculator, and Games Hub.
// Calculator and Games Hub are separate sites; only what can be verified here (where they are and how to open them) is covered.
window.MunetiosHelp.add("weather", [
  { s: "weather-get-started", t: "Get started with Munetios Weather", p: true, k: "weather forecast locations add city",
    d: "Add a city to see its forecast, alerts, and sun times.",
    b: `## Add a location
1. Search for a city, or type coordinates like 40.7128, -74.0060.
2. Or choose Use my location, or Pick on map (right-click or press and hold on the map).
3. Add it to your locations. Reorder, remove, or copy coordinates from a location's menu.`,
    r: ["weather-forecast", "weather-units"] },
  { s: "weather-forecast", t: "Read the hourly and 16-day forecast", k: "hourly forecast 16 day charts precipitation wind",
    d: "Hourly forecasts, charts, and a 16-day outlook.",
    b: `## Forecasts
See the next 24 hours, a 16-day forecast, and forecast charts for temperature, chance of precipitation, precipitation amount, and wind over 24 hours, 48 hours, 7 days, or 16 days. Charts can also be shown as a table.
## Next two hours
A short-term note tells you whether precipitation is starting, stopping, or continuing in the next 2 hours.`,
    r: ["weather-conditions"] },
  { s: "weather-conditions", t: "Current conditions explained", k: "feels like humidity dew point uv pressure visibility cloud cover",
    d: "Feels like, humidity, UV index, pressure, and more.",
    b: `## Conditions
Temperature and feels like (with why it feels colder or warmer), humidity, dew point, wind and gusts, pressure (rising, falling, or steady), UV index, visibility, cloud cover, precipitation, and snowfall.`,
    r: ["weather-air-quality", "weather-forecast"] },
  { s: "weather-air-quality", t: "Air quality", k: "air quality aqi pm2.5",
    d: "US and European air quality indexes.",
    b: `## Air quality
Weather shows the US AQI and European AQI, from Good to Hazardous, and PM2.5 in µg/m³.`,
    r: ["weather-conditions"] },
  { s: "weather-alerts", t: "Weather alerts", k: "alerts warnings weather.gov national weather service",
    d: "Alerts from the National Weather Service.",
    b: `## Alerts
Alerts come from the National Weather Service (weather.gov) and cover the United States and its territories. Each alert shows its severity and urgency, and how long it lasts.`,
    r: ["weather-get-started"] },
  { s: "weather-sun-moon", t: "Sunrise, sunset, and the moon", k: "sunrise sunset dawn dusk day length moon phase",
    d: "Sun times, day length, sun angle, and moon phase.",
    b: `## Sun
See dawn, sunrise, solar noon, sunset, and dusk, day length compared with yesterday, a 24-hour sun dial, the sun's angle through the day, and how daylight changes through the year. Polar day and polar night are shown where they happen.
## Moon
See the moon phase, from new moon to full moon.`,
    r: ["weather-forecast"] },
  { s: "weather-units", t: "Change units, time format, and theme", k: "units fahrenheit celsius miles kilometers wind pressure settings theme",
    d: "Choose temperature, distance, wind, and pressure units.",
    b: `## Settings
- Temperature: Fahrenheit (°F) or Celsius (°C).
- Precipitation: inches or millimeters. Distance: miles or kilometers.
- Wind: km/h, mph, m/s, or knots. Pressure: hPa or inHg.
- Time format: automatic, 12-hour (NM and AN), or 24-hour.
- Theme, language, and Animated sky (moving clouds, rain, snow, and stars).`,
    r: ["weather-get-started", "accessibility-motion"] },
  { s: "weather-sky-previews", t: "Sky previews", k: "sky previews animated sky",
    d: "Preview how the sky looks in different conditions.",
    b: `## Sky previews
Open Sky previews to see a condition and time of day, such as dawn, day, sunset, or night. Choose Back to live sky to return.`,
    r: ["weather-units"] },
  { s: "weather-rate-limit", t: "Too many weather requests", k: "rate limit too many requests",
    d: "What to do if Weather asks you to wait.",
    b: `## Rate limits
If you see "Too many weather requests," wait a few minutes and try again.`,
    r: ["troubleshooting-rate-limit"] },
  { s: "weather-location-permission", t: "Use my location doesn't work", k: "location permission denied gps",
    d: "Allow location access or add a city instead.",
    b: `## Location access
Use my location needs permission from your browser. If it says "Couldn't get your location," allow location for the site in your browser settings, or search for your city instead.`,
    r: ["weather-get-started"] },
]);

window.MunetiosHelp.add("meals", [
  { s: "meals-get-started", t: "Plan your week with Munetios Meals", p: true, k: "meals meal plan week planner breakfast lunch dinner",
    d: "Plan breakfast, lunch, dinner, and snacks for the week.",
    b: `## Week planner
The planner shows every day with slots for each meal type. Move between weeks, jump to this week, and add a meal on any day. Plan again reuses a meal you liked.
## Where to find Meals
Meals is also in Munetios Calendar as its Meals page. It syncs with end-to-end encryption when you sign in.`,
    r: ["meals-recipes", "meals-shopping"] },
  { s: "meals-recipes", t: "Add recipes and nutrition", k: "recipe ingredients steps servings nutrition calories",
    d: "Full recipes with ingredients, steps, servings, and nutrition.",
    b: `## Recipe details
- Servings: scale with Fewer servings and More servings.
- Prep and cook time in minutes.
- Ingredients and steps, one per line.
- Nutrition: calories (kcal), protein, carbs, and fat in grams.
- Dietary tags, a rating out of 5, and notes.`,
    r: ["meals-dietary"] },
  { s: "meals-dietary", t: "Filter by dietary tags", k: "vegetarian vegan gluten-free dairy-free tags",
    d: "Tag meals and find them by diet.",
    b: `## Tags
Vegetarian, Vegan, Gluten-free, Dairy-free, High protein, Low carb, and Nut-free. Filter meals by tag, and sort by newest, oldest, name, or calories.`,
    r: ["meals-recipes"] },
  { s: "meals-calories", t: "Set a daily calorie goal", k: "calorie goal today summary",
    d: "Track calories against your goal.",
    b: `## Calorie goal
Set a daily calorie goal. The Today summary shows calories eaten against your goal, how much is left, or how far over you are.`,
    r: ["meals-recipes"] },
  { s: "meals-shopping", t: "Build a shopping list", p: true, k: "shopping list groceries ingredients",
    d: "Combine ingredients from upcoming meals into one list.",
    b: `## Shopping list
The list combines ingredients from your upcoming meals (the next 7 days or all upcoming). Add your own items, check items off, clear checked items, copy the list, or download it.`,
    r: ["meals-get-started"] },
  { s: "meals-print", t: "Print a recipe", k: "print recipe",
    d: "Print any recipe.",
    b: `## Print
Open a meal and choose Print to print its recipe.`,
    r: ["meals-recipes"] },
  { s: "meals-calendar", t: "Use Meals in Munetios Calendar", k: "calendar meals page",
    d: "Open Meals from Calendar.",
    b: `## In Calendar
Open Munetios Calendar and choose Meals to plan meals next to your events.`,
    r: ["calendar-tasks-meals"] },
  { s: "meals-sync", t: "Sync meals across devices", k: "sync account encrypted",
    d: "Sign in to keep meals the same everywhere.",
    b: `## Sync
Sign in with your Munetios account. Meals syncs with end-to-end encryption. Without an account, meals stay on your device.`,
    r: ["accounts-sync"] },
]);

window.MunetiosHelp.add("calculator", [
  { s: "calculator-open", t: "Open Munetios Calculator", k: "calculator open where",
    d: "Where to find Munetios Calculator.",
    b: `## Open it
Munetios Calculator is at [calculator.munetios.com](https://calculator.munetios.com/). You can also open it from the Apps menu and the footer on Munetios Search.`,
    r: ["accessibility-language"] },
]);

window.MunetiosHelp.add("games", [
  { s: "games-open", t: "Open the Munetios Games Hub", k: "games hub open where",
    d: "Where to find the Munetios Games Hub.",
    b: `## Open it
The Munetios Games Hub is at [games.munetios.com](https://games.munetios.com/).
> On school devices, your school's WebFilter rules may block games.`,
    r: ["webfilter-check-url"] },
]);
