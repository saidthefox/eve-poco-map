import React, { useState, useEffect, useCallback, useRef } from 'react';
import RegionMap from './components/RegionMap';
import SystemPanel from './components/SystemPanel';
import RegionSelector from './components/RegionSelector';
import PocoUploader from './components/PocoUploader';
import './App.css';

function App() {
  const [universeData, setUniverseData] = useState(null);
  const [pocoData, setPocoData] = useState({});
  const [selectedRegion, setSelectedRegion] = useState(null);
  const [selectedSystem, setSelectedSystem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [view, setView] = useState('regions'); // 'regions' or 'region'

  // Fetch universe data on mount
  useEffect(() => {
    async function fetchData() {
      try {
        setLoading(true);
        const response = await fetch('/api/universe/empire');
        if (!response.ok) throw new Error('Failed to fetch universe data');
        const data = await response.json();
        setUniverseData(data);
        
        // Also fetch POCO data if available
        const pocoResponse = await fetch('/api/poco');
        if (pocoResponse.ok) {
          const poco = await pocoResponse.json();
          setPocoData(poco);
        }
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, []);

  const handleRegionSelect = useCallback((region) => {
    setSelectedRegion(region);
    setSelectedSystem(null);
    setView('region');
  }, []);

  const handleSystemSelect = useCallback((system) => {
    setSelectedSystem(system);
  }, []);

  const handleBackToRegions = useCallback(() => {
    setView('regions');
    setSelectedRegion(null);
    setSelectedSystem(null);
  }, []);

  const handlePocoUpload = useCallback((data) => {
    setPocoData(data);
  }, []);

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="loading-content">
          <div className="loading-spinner"></div>
          <h1>EVE POCO MAP</h1>
          <p>Loading universe data...</p>
          <p className="loading-hint">First load may take several minutes as data is fetched from ESI</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="error-screen">
        <h1>Error Loading Data</h1>
        <p>{error}</p>
        <p>Make sure the server is running on port 3001</p>
        <button onClick={() => window.location.reload()}>Retry</button>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-left">
          <h1 onClick={handleBackToRegions}>EVE POCO MAP</h1>
          {selectedRegion && (
            <div className="breadcrumb">
              <span className="separator">›</span>
              <span className="region-name">{selectedRegion.name}</span>
            </div>
          )}
        </div>
        <div className="header-right">
          <PocoUploader onUpload={handlePocoUpload} pocoCount={Object.keys(pocoData).length} />
          {view === 'region' && (
            <button className="back-btn" onClick={handleBackToRegions}>
              ← All Regions
            </button>
          )}
        </div>
      </header>

      <main className="app-main">
        {view === 'regions' ? (
          <RegionSelector
            regions={universeData?.regions || []}
            systems={universeData?.systems || {}}
            pocoData={pocoData}
            onSelectRegion={handleRegionSelect}
          />
        ) : (
          <RegionMap
            region={selectedRegion}
            systems={universeData?.systems || {}}
            connections={universeData?.connections || []}
            pocoData={pocoData}
            selectedSystem={selectedSystem}
            onSelectSystem={handleSystemSelect}
          />
        )}

        {selectedSystem && (
          <SystemPanel
            system={selectedSystem}
            pocoData={pocoData[selectedSystem.id]}
            onClose={() => setSelectedSystem(null)}
          />
        )}
      </main>

      <footer className="app-footer">
        <div className="stats">
          <span>{universeData?.stats?.regionCount || 0} Regions</span>
          <span>{universeData?.stats?.systemCount || 0} Systems</span>
          <span>{Object.keys(pocoData).length} POCOs Loaded</span>
        </div>
        <div className="legend">
          <span className="legend-item high">High-sec</span>
          <span className="legend-item low">Low-sec</span>
          <span className="legend-item null">Null-sec</span>
          <span className="legend-item poco">Has POCO Data</span>
        </div>
      </footer>
    </div>
  );
}

export default App;
