# EVE POCO Map

A Dotlan-style flat map viewer for EVE Online focused on displaying Player Owned Customs Office (POCO) data for empire space.

![EVE POCO Map](https://i.imgur.com/placeholder.png)

## Features

- **Dotlan-style Map Visualization**: Interactive flat map showing star systems and their connections
- **Empire Space Focus**: Pre-configured to show all empire regions (Amarr, Caldari, Gallente, Minmatar space)
- **Security Status Display**: Systems color-coded by security status (High/Low/Null)
- **POCO Data Integration**: Upload your JSON POCO data and visualize ownership across systems
- **Region Browser**: Click through regions to explore individual system maps
- **Pan & Zoom**: Full map navigation with mouse drag and scroll
- **System Details**: Click any system to see details and POCO ownership info

## Quick Start

### Prerequisites

- Node.js 18+ 
- npm or yarn

### Installation

1. **Clone/download the project**

2. **Install dependencies**:
   ```bash
   cd eve-poco-map
   npm install
   cd client
   npm install
   cd ..
   ```

3. **Fetch universe data** (first time only - takes 10-15 minutes):
   ```bash
   npm run fetch-data
   ```
   This downloads all empire space system data from ESI and caches it locally.

4. **Start the application**:
   ```bash
   # Terminal 1 - Start backend server
   npm run server
   
   # Terminal 2 - Start React frontend
   cd client
   npm start
   ```

5. **Open your browser** to `http://localhost:3000`

### Alternative: Run Both Together

```bash
npm run dev
```

This uses `concurrently` to run both the server and client.

## POCO Data Format

Upload your POCO data as a JSON file. The app supports two formats:

### Format 1: Object keyed by System ID

```json
{
  "30000142": [
    {
      "planet_name": "Jita IV - Moon 4",
      "owner": "Caldari Navy",
      "owner_id": 1000035,
      "tax_rate": 0.10,
      "alliance": null
    },
    {
      "planet_name": "Jita V",
      "owner": "Some Corp",
      "tax_rate": 0.05
    }
  ],
  "30000144": [...]
}
```

### Format 2: Array with system_id field

```json
[
  {
    "system_id": 30000142,
    "planet_name": "Jita IV - Moon 4",
    "owner": "Caldari Navy",
    "tax_rate": 0.10
  },
  {
    "system_id": 30000142,
    "planet_name": "Jita V",
    "owner": "Some Corp",
    "tax_rate": 0.05
  }
]
```

### Supported POCO Fields

The app will display any fields you include, but these are recognized specially:

| Field | Description |
|-------|-------------|
| `planet_name` / `planetName` | Name of the planet |
| `owner` / `owner_name` | Corporation/entity that owns the POCO |
| `owner_id` | EVE ID of the owner |
| `tax_rate` / `taxRate` | Tax rate (0.0 - 1.0) |
| `alliance` | Alliance name if applicable |
| `standing_required` | Standing requirement to use |

## Project Structure

```
eve-poco-map/
├── server/
│   ├── index.js           # Express API server
│   ├── fetchUniverseData.js # ESI data fetcher script
│   └── data/              # Cached universe data (auto-created)
├── client/
│   ├── public/
│   │   └── index.html
│   └── src/
│       ├── App.js         # Main application
│       ├── App.css        # Global styles
│       └── components/
│           ├── RegionSelector.js  # Region browser view
│           ├── RegionMap.js       # System map visualization
│           ├── SystemPanel.js     # System detail panel
│           └── PocoUploader.js    # JSON upload component
├── package.json
└── README.md
```

## API Endpoints

The server provides these endpoints:

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/universe/empire` | GET | Get all empire universe data |
| `/api/regions` | GET | Get all regions (add `?empire=true` for empire only) |
| `/api/poco` | GET | Get uploaded POCO data |
| `/api/poco` | POST | Upload new POCO data |

## ESI Authentication (Optional)

If you want to fetch live POCO data from ESI instead of uploading JSON, you'll need to set up ESI authentication:

### 1. Create an ESI Application

1. Go to [EVE Developers](https://developers.eveonline.com/)
2. Log in with your EVE account
3. Click "Manage Applications" → "Create New Application"
4. Fill in:
   - **Name**: Your app name (e.g., "My POCO Map")
   - **Description**: Brief description
   - **Connection Type**: Authentication & API Access
   - **Callback URL**: `http://localhost:3001/callback`
   - **Scopes**: Select `esi-planets.read_customs_offices.v1`
5. Save and note your **Client ID** and **Secret Key**

### 2. Configure the App

Create a `.env` file in the project root:

```env
ESI_CLIENT_ID=your_client_id_here
ESI_SECRET_KEY=your_secret_key_here
ESI_CALLBACK_URL=http://localhost:3001/callback
```

### 3. ESI Endpoints for POCOs

The relevant ESI endpoint is:
- `GET /corporations/{corporation_id}/customs_offices/` - requires `esi-planets.read_customs_offices.v1` scope

Note: This only returns POCOs owned by your corporation, not all POCOs in a system.

## Customization

### Adding More Regions

Edit `server/index.js` and add region IDs to `EMPIRE_REGION_IDS`:

```javascript
const EMPIRE_REGION_IDS = [
  // ... existing IDs
  10000003, // Add new region ID
];
```

Then re-run the data fetch: `npm run fetch-data`

### Changing Map Colors

Edit `client/src/App.css` CSS variables:

```css
:root {
  --high-sec: #3b82f6;   /* Blue for high-sec */
  --low-sec: #f59e0b;    /* Orange for low-sec */
  --null-sec: #ef4444;   /* Red for null-sec */
  --poco-marker: #10b981; /* Green for POCO indicator */
}
```

## Troubleshooting

### "Failed to fetch universe data"

- Make sure the server is running on port 3001
- Check if `server/data/empire_universe.json` exists
- Try running `npm run fetch-data` again

### Data fetch takes forever

- ESI has rate limits; the script respects these with delays
- First fetch takes 10-15 minutes for all empire systems
- Subsequent runs use cached data

### Map doesn't show systems

- Ensure data was fetched successfully
- Check browser console for errors
- Try clearing cache: delete `server/data/` folder and re-fetch

## Credits

- Universe data from [EVE Swagger Interface (ESI)](https://esi.evetech.net/)
- Inspired by [Dotlan EVE Maps](https://evemaps.dotlan.net/)
- Built with React and D3.js

## License

MIT - Use freely for personal or commercial projects.

---

**Fly safe! o7**
