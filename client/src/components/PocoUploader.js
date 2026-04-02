import React, { useRef, useState } from 'react';
import './PocoUploader.css';

function PocoUploader({ onUpload, pocoCount }) {
  const fileInputRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);
  const [showHelp, setShowHelp] = useState(false);

  const handleFileSelect = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    setUploading(true);
    setError(null);

    try {
      const text = await file.text();
      const data = JSON.parse(text);
      
      // Normalize POCO data format
      // Expecting either:
      // 1. { systemId: [...pocos], ... }
      // 2. { systemId: { ...pocoData }, ... }
      // 3. [ { system_id: x, ... }, ... ]
      
      let normalizedData = {};
      
      if (Array.isArray(data)) {
        // Array format - group by system_id
        data.forEach(poco => {
          const systemId = poco.system_id || poco.systemId || poco.solar_system_id;
          if (systemId) {
            if (!normalizedData[systemId]) {
              normalizedData[systemId] = [];
            }
            normalizedData[systemId].push(poco);
          }
        });
      } else if (typeof data === 'object') {
        // Object format - assume keys are system IDs
        normalizedData = data;
      }

      // Send to server for persistence
      const response = await fetch('/api/poco', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(normalizedData)
      });

      if (!response.ok) {
        throw new Error('Failed to save POCO data');
      }

      onUpload(normalizedData);
      
    } catch (err) {
      console.error('Error parsing POCO data:', err);
      setError(err.message);
    } finally {
      setUploading(false);
      // Reset file input
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  return (
    <div className="poco-uploader">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
        onChange={handleFileSelect}
        style={{ display: 'none' }}
      />
      
      <button 
        className={`upload-btn ${pocoCount > 0 ? 'has-data' : ''}`}
        onClick={() => fileInputRef.current?.click()}
        disabled={uploading}
      >
        {uploading ? (
          'Uploading...'
        ) : pocoCount > 0 ? (
          `📊 ${pocoCount} Systems`
        ) : (
          '📤 Upload POCO Data'
        )}
      </button>
      
      <button 
        className="help-btn"
        onClick={() => setShowHelp(!showHelp)}
        title="POCO JSON Format Help"
      >
        ?
      </button>
      
      {error && (
        <div className="upload-error">
          Error: {error}
        </div>
      )}
      
      {showHelp && (
        <div className="format-help">
          <h4>POCO JSON Format</h4>
          <p>Your JSON should be in one of these formats:</p>
          
          <div className="format-example">
            <h5>Format 1: Object keyed by system ID</h5>
            <pre>{`{
  "30000142": [
    {
      "planet_name": "Jita IV",
      "owner": "Caldari Navy",
      "tax_rate": 0.10
    }
  ],
  "30000144": [...]
}`}</pre>
          </div>
          
          <div className="format-example">
            <h5>Format 2: Array with system_id</h5>
            <pre>{`[
  {
    "system_id": 30000142,
    "planet_name": "Jita IV",
    "owner": "Caldari Navy",
    "tax_rate": 0.10
  },
  ...
]`}</pre>
          </div>
          
          <button className="close-help" onClick={() => setShowHelp(false)}>
            Close
          </button>
        </div>
      )}
    </div>
  );
}

export default PocoUploader;
