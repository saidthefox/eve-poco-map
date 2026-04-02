import React from 'react';
import './SystemPanel.css';

function SystemPanel({ system, pocoData, onClose }) {
  const secColor = system.security_status >= 0.5 
    ? 'var(--high-sec)' 
    : system.security_status > 0 
      ? 'var(--low-sec)' 
      : 'var(--null-sec)';

  return (
    <div className="system-panel">
      <div className="panel-header">
        <div className="panel-title">
          <h2>{system.name}</h2>
          <span 
            className="panel-sec" 
            style={{ color: secColor }}
          >
            {system.security_status.toFixed(2)}
          </span>
        </div>
        <button className="close-btn" onClick={onClose}>×</button>
      </div>
      
      <div className="panel-content">
        <div className="system-info">
          <div className="info-row">
            <span className="info-label">Region</span>
            <span className="info-value">{system.region_name}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Constellation</span>
            <span className="info-value">{system.constellation_name}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Planets</span>
            <span className="info-value">{system.planets}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Stargates</span>
            <span className="info-value">{system.stargates?.length || 0}</span>
          </div>
        </div>
        
        <div className="poco-section">
          <h3>POCO Data</h3>
          
          {pocoData ? (
            <div className="poco-data">
              {/* Handle different POCO data formats */}
              {Array.isArray(pocoData) ? (
                // If POCO data is an array of POCOs
                pocoData.map((poco, idx) => (
                  <div key={idx} className="poco-item">
                    <div className="poco-planet">
                      {poco.planet_name || poco.planetName || `Planet ${poco.planet_id || poco.planetId || idx + 1}`}
                    </div>
                    <div className="poco-details">
                      {poco.owner && (
                        <div className="poco-row">
                          <span className="poco-label">Owner</span>
                          <span className="poco-value owner">{poco.owner}</span>
                        </div>
                      )}
                      {poco.owner_name && (
                        <div className="poco-row">
                          <span className="poco-label">Owner</span>
                          <span className="poco-value owner">{poco.owner_name}</span>
                        </div>
                      )}
                      {poco.tax_rate !== undefined && (
                        <div className="poco-row">
                          <span className="poco-label">Tax Rate</span>
                          <span className="poco-value">{(poco.tax_rate * 100).toFixed(1)}%</span>
                        </div>
                      )}
                      {poco.taxRate !== undefined && (
                        <div className="poco-row">
                          <span className="poco-label">Tax Rate</span>
                          <span className="poco-value">{(poco.taxRate * 100).toFixed(1)}%</span>
                        </div>
                      )}
                      {poco.alliance && (
                        <div className="poco-row">
                          <span className="poco-label">Alliance</span>
                          <span className="poco-value">{poco.alliance}</span>
                        </div>
                      )}
                      {poco.standing_required !== undefined && (
                        <div className="poco-row">
                          <span className="poco-label">Standing Req</span>
                          <span className="poco-value">{poco.standing_required}</span>
                        </div>
                      )}
                    </div>
                  </div>
                ))
              ) : typeof pocoData === 'object' ? (
                // If POCO data is a single object or has custom format
                <div className="poco-custom">
                  {Object.entries(pocoData).map(([key, value]) => (
                    <div key={key} className="poco-row">
                      <span className="poco-label">{formatLabel(key)}</span>
                      <span className="poco-value">
                        {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="poco-raw">{String(pocoData)}</div>
              )}
            </div>
          ) : (
            <div className="no-poco">
              <p>No POCO data available for this system.</p>
              <p className="hint">Upload your POCO JSON data using the button in the header.</p>
            </div>
          )}
        </div>
        
        <div className="panel-footer">
          <a 
            href={`https://evemaps.dotlan.net/system/${system.name}`}
            target="_blank"
            rel="noopener noreferrer"
            className="external-link"
          >
            View on Dotlan ↗
          </a>
          <a 
            href={`https://zkillboard.com/system/${system.id}/`}
            target="_blank"
            rel="noopener noreferrer"
            className="external-link"
          >
            View on zKillboard ↗
          </a>
        </div>
      </div>
    </div>
  );
}

function formatLabel(key) {
  return key
    .replace(/_/g, ' ')
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, str => str.toUpperCase())
    .trim();
}

export default SystemPanel;
