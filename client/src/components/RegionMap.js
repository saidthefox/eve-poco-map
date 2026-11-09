import React, { useEffect, useRef, useMemo, useState, useCallback } from 'react';
import * as d3 from 'd3';
import './RegionMap.css';

function RegionMap({ region, systems, connections, pocoData, diffData, diffMode, selectedSystem, onSelectSystem }) {
  const svgRef = useRef(null);
  const containerRef = useRef(null);
  const [transform, setTransform] = useState({ x: 0, y: 0, k: 1 });
  const [hoveredSystem, setHoveredSystem] = useState(null);
  const [selectedCorp, setSelectedCorp] = useState(null);

  // Filter systems and connections for this region
  const regionData = useMemo(() => {
    const regionSystems = Object.values(systems).filter(s => s.region_id === region.id);
    const systemIds = new Set(regionSystems.map(s => s.id));
    
    const regionConnections = connections.filter(c => 
      systemIds.has(c.from) && systemIds.has(c.to)
    );
    
    // Group systems by constellation for layout
    const constellations = {};
    regionSystems.forEach(sys => {
      if (!constellations[sys.constellation_id]) {
        constellations[sys.constellation_id] = {
          id: sys.constellation_id,
          name: sys.constellation_name,
          systems: []
        };
      }
      constellations[sys.constellation_id].systems.push(sys);
    });
    
    return {
      systems: regionSystems,
      connections: regionConnections,
      constellations: Object.values(constellations)
    };
  }, [region, systems, connections]);

  // Calculate corps in this region with POCO counts
  const regionCorps = useMemo(() => {
    const corpData = {};
    
    regionData.systems.forEach(sys => {
      const systemPocos = pocoData[sys.id];
      if (Array.isArray(systemPocos)) {
        systemPocos.forEach(poco => {
          const corp = poco.owner || poco.owner_name || poco.corp || 'Unknown';
          if (!corpData[corp]) {
            corpData[corp] = {
              count: 0,
              systems: new Set()
            };
          }
          corpData[corp].count++;
          corpData[corp].systems.add(sys.id);
        });
      }
    });
    
    return Object.entries(corpData)
      .map(([name, data]) => ({
        name,
        count: data.count,
        systems: Array.from(data.systems)
      }))
      .sort((a, b) => b.count - a.count);
  }, [regionData.systems, pocoData]);

  // Compute oldest/newest scanned systems from POCO last_seen timestamps
  const scanRecency = useMemo(() => {
    const now = Date.now();
    let oldest = null; // longest ago
    let newest = null; // most recently

    for (const sys of regionData.systems) {
      const pocos = pocoData[sys.id];
      if (!Array.isArray(pocos) || pocos.length === 0) continue;

      // Find the most recent last_seen for this system
      let maxTs = null;
      for (const poco of pocos) {
        if (!poco.last_seen) continue;
        const ts = new Date(poco.last_seen).getTime();
        if (!isNaN(ts) && (maxTs === null || ts > maxTs)) maxTs = ts;
      }
      if (maxTs === null) continue;

      const ageMs = now - maxTs;
      if (oldest === null || ageMs > oldest.ageMs) oldest = { sys, ageMs };
      if (newest === null || ageMs < newest.ageMs) newest = { sys, ageMs };
    }

    const fmt = (ms) => {
      const h = ms / 3600000;
      if (h < 1)   return `${Math.round(h * 60)}m ago`;
      if (h < 48)  return `${Math.round(h)}h ago`;
      return `${Math.round(h / 24)}d ago`;
    };

    return {
      oldest: oldest ? { name: oldest.sys.name, label: fmt(oldest.ageMs) } : null,
      newest: newest ? { name: newest.sys.name, label: fmt(newest.ageMs) } : null,
    };
  }, [regionData.systems, pocoData]);

  // Calculate layout positions using force simulation
  const layout = useMemo(() => {
    const { systems: regionSystems, connections: regionConnections } = regionData;
    
    if (regionSystems.length === 0) return { nodes: [], links: [] };
    
    // Create nodes with initial positions based on actual coordinates
    const nodes = regionSystems.map(sys => {
      // Use EVE coordinates projected to 2D
      const x = sys.position ? sys.position.x / 1e15 : Math.random() * 800;
      const y = sys.position ? sys.position.z / 1e15 : Math.random() * 600;
      
      return {
        id: sys.id,
        system: sys,
        x,
        y,
        fx: null,
        fy: null
      };
    });
    
    // Create links
    const links = regionConnections.map(conn => ({
      source: conn.from,
      target: conn.to,
      type: conn.type
    }));
    
    // Run force simulation
    const simulation = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links)
        .id(d => d.id)
        .distance(60)
        .strength(0.8)
      )
      .force('charge', d3.forceManyBody()
        .strength(-150)
        .distanceMax(300)
      )
      .force('collision', d3.forceCollide().radius(25))
      .force('center', d3.forceCenter(0, 0))
      .stop();
    
    // Run simulation synchronously
    for (let i = 0; i < 300; i++) {
      simulation.tick();
    }
    
    // Normalize positions to fit viewport
    const xExtent = d3.extent(nodes, d => d.x);
    const yExtent = d3.extent(nodes, d => d.y);
    
    const width = 1200;
    const height = 800;
    const padding = 100;
    
    const xScale = d3.scaleLinear()
      .domain(xExtent)
      .range([padding, width - padding]);
    
    const yScale = d3.scaleLinear()
      .domain(yExtent)
      .range([padding, height - padding]);
    
    nodes.forEach(node => {
      node.x = xScale(node.x);
      node.y = yScale(node.y);
    });
    
    return { nodes, links, width, height };
  }, [regionData]);

  // Get security status color
  const getSecColor = useCallback((secStatus) => {
    if (secStatus >= 0.45) return 'var(--high-sec)';
    if (secStatus > 0) return 'var(--low-sec)';
    return 'var(--null-sec)';
  }, []);

  const getSecGlow = useCallback((secStatus) => {
    if (secStatus >= 0.45) return 'var(--high-sec-glow)';
    if (secStatus > 0) return 'var(--low-sec-glow)';
    return 'var(--null-sec-glow)';
  }, []);

  // Setup zoom behavior
  useEffect(() => {
    if (!svgRef.current || !containerRef.current) return;

    const svg = d3.select(svgRef.current);
    const container = containerRef.current;
    
    const zoom = d3.zoom()
      .scaleExtent([0.3, 4])
      .on('zoom', (event) => {
        setTransform({
          x: event.transform.x,
          y: event.transform.y,
          k: event.transform.k
        });
      });
    
    svg.call(zoom);
    
    // Initial center
    const { width: cw, height: ch } = container.getBoundingClientRect();
    const initialX = (cw - layout.width) / 2;
    const initialY = (ch - layout.height) / 2;
    svg.call(zoom.transform, d3.zoomIdentity.translate(initialX, initialY));
    
    return () => {
      svg.on('.zoom', null);
    };
  }, [layout.width, layout.height]);

  // Create node lookup for links
  const nodeById = useMemo(() => {
    const map = {};
    layout.nodes.forEach(node => {
      map[node.id] = node;
    });
    return map;
  }, [layout.nodes]);

  return (
    <div className="region-map" ref={containerRef}>
      <svg ref={svgRef} className="map-svg">
        <defs>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" result="coloredBlur"/>
            <feMerge>
              <feMergeNode in="coloredBlur"/>
              <feMergeNode in="SourceGraphic"/>
            </feMerge>
          </filter>
          <filter id="glow-strong" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="5" result="coloredBlur"/>
            <feMerge>
              <feMergeNode in="coloredBlur"/>
              <feMergeNode in="SourceGraphic"/>
            </feMerge>
          </filter>
        </defs>
        
        <g transform={`translate(${transform.x}, ${transform.y}) scale(${transform.k})`}>
          {/* Connection lines */}
          <g className="connections">
            {layout.links.map((link, i) => {
              const source = typeof link.source === 'object' ? link.source : nodeById[link.source];
              const target = typeof link.target === 'object' ? link.target : nodeById[link.target];
              
              if (!source || !target) return null;
              
              const isRegional = link.type === 'regional';
              const isConstellation = link.type === 'constellation';
              
              return (
                <line
                  key={`${source.id}-${target.id}`}
                  x1={source.x}
                  y1={source.y}
                  x2={target.x}
                  y2={target.y}
                  className={`connection ${link.type}`}
                  strokeDasharray={isRegional ? '5,5' : isConstellation ? '2,2' : 'none'}
                />
              );
            })}
          </g>
          
          {/* System nodes */}
          <g className="systems">
            {layout.nodes.map(node => {
              const sys = node.system;
              const systemPocos = pocoData[sys.id];
              const hasPoco = systemPocos && Array.isArray(systemPocos) && systemPocos.length > 0;
              
              // Check if this system has POCOs from selected corp
              const hasSelectedCorpPoco = selectedCorp && hasPoco && 
                systemPocos.some(poco => 
                  (poco.owner || poco.owner_name || poco.corp) === selectedCorp
                );
              
              const isSelected = selectedSystem?.id === sys.id;
              const isHovered = hoveredSystem?.id === sys.id;
              const secColor = getSecColor(sys.security_status);
              
              // Diff mode coloring
              let ringColor = hasSelectedCorpPoco ? '#9d7bd8' : 'var(--poco-marker)';
              let showRing = selectedCorp ? hasSelectedCorpPoco : hasPoco;
              if (diffMode) {
                const sysDiff = diffData && diffData[sys.id];
                if (sysDiff) {
                  const hasAdded   = sysDiff.added.length > 0;
                  const hasRemoved = sysDiff.removed.length > 0;
                  const hasChanged = sysDiff.changed.length > 0;
                  showRing = true;
                  if (hasAdded && !hasRemoved && !hasChanged) {
                    ringColor = 'var(--diff-added)';
                  } else if (hasRemoved && !hasAdded && !hasChanged) {
                    ringColor = 'var(--diff-removed)';
                  } else {
                    ringColor = 'var(--diff-changed)';
                  }
                } else {
                  showRing = hasPoco;
                  ringColor = 'var(--poco-marker)';
                }
              }
              
              return (
                <g
                  key={sys.id}
                  className={`system-node ${isSelected ? 'selected' : ''} ${isHovered ? 'hovered' : ''}`}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={() => onSelectSystem(sys)}
                  onMouseEnter={() => setHoveredSystem(sys)}
                  onMouseLeave={() => setHoveredSystem(null)}
                >
                  {/* Outer glow for POCO systems */}
                  {showRing && (
                    <circle
                      r={16}
                      fill="none"
                      stroke={ringColor}
                      strokeWidth="2"
                      opacity="0.6"
                      filter="url(#glow)"
                    />
                  )}
                  
                  {/* Main system circle */}
                  <circle
                    r={isHovered || isSelected ? 10 : 8}
                    fill={secColor}
                    filter={isHovered || isSelected ? 'url(#glow-strong)' : 'url(#glow)'}
                    className="system-circle"
                  />
                  
                  {/* Center dot for systems with POCOs */}
                  {hasPoco && (
                    <circle
                      r={3}
                      fill="var(--poco-marker)"
                    />
                  )}
                  
                  {/* System name */}
                  <text
                    y={20}
                    className="system-label"
                    textAnchor="middle"
                    style={{
                      fontSize: isHovered || isSelected ? '12px' : '10px',
                      opacity: isHovered || isSelected ? 1 : 0.8
                    }}
                  >
                    {sys.name}
                  </text>
                  
                  {/* Security status */}
                  <text
                    y={32}
                    className="system-sec"
                    textAnchor="middle"
                    fill={secColor}
                  >
                    {sys.security_status.toFixed(1)}
                  </text>
                </g>
              );
            })}
          </g>
        </g>
      </svg>
      
      {/* Hover tooltip */}
      {hoveredSystem && !selectedSystem && (
        <div 
          className="system-tooltip"
          style={{
            left: nodeById[hoveredSystem.id]?.x * transform.k + transform.x + 20,
            top: nodeById[hoveredSystem.id]?.y * transform.k + transform.y - 20
          }}
        >
          <div className="tooltip-header">
            <span className="tooltip-name">{hoveredSystem.name}</span>
            <span 
              className="tooltip-sec"
              style={{ color: getSecColor(hoveredSystem.security_status) }}
            >
              {hoveredSystem.security_status.toFixed(2)}
            </span>
          </div>
          <div className="tooltip-info">
            <span>{hoveredSystem.constellation_name}</span>
            <span>{hoveredSystem.planets} planets</span>
          </div>
          {pocoData[hoveredSystem.id] && (
            <div className="tooltip-poco">
              POCO data available - Click for details
            </div>
          )}
        </div>
      )}
      
      {/* Zoom controls */}
      <div className="map-controls">
        <button onClick={() => {
          const svg = d3.select(svgRef.current);
          svg.transition().call(
            d3.zoom().scaleBy,
            1.5
          );
        }}>+</button>
        <button onClick={() => {
          const svg = d3.select(svgRef.current);
          svg.transition().call(
            d3.zoom().scaleBy,
            0.67
          );
        }}>−</button>
        <button onClick={() => {
          const svg = d3.select(svgRef.current);
          const container = containerRef.current;
          const { width: cw, height: ch } = container.getBoundingClientRect();
          svg.transition().call(
            d3.zoom().transform,
            d3.zoomIdentity.translate((cw - layout.width) / 2, (ch - layout.height) / 2)
          );
        }}>⌂</button>
      </div>
      
      {/* Region info overlay */}
      <div className="region-info">
        <div className="info-stat">
          <span className="stat-value">{regionData.systems.length}</span>
          <span className="stat-label">Systems</span>
        </div>
        <div className="info-stat">
          <span className="stat-value">{regionData.constellations.length}</span>
          <span className="stat-label">Constellations</span>
        </div>
        {diffMode ? (
          <>
            <div className="info-stat">
              <span className="stat-value" style={{color:'var(--diff-added)'}}>
                {regionData.systems.filter(s => diffData && diffData[s.id]?.added.length).length}
              </span>
              <span className="stat-label">New</span>
            </div>
            <div className="info-stat">
              <span className="stat-value" style={{color:'var(--diff-removed)'}}>
                {regionData.systems.filter(s => diffData && diffData[s.id]?.removed.length).length}
              </span>
              <span className="stat-label">Lost</span>
            </div>
            <div className="info-stat">
              <span className="stat-value" style={{color:'var(--diff-changed)'}}>
                {regionData.systems.filter(s => diffData && diffData[s.id]?.changed.length).length}
              </span>
              <span className="stat-label">Changed</span>
            </div>
          </>
        ) : (
          <>
            <div className="info-stat">
              <span className="stat-value">
                {regionData.systems.filter(s => pocoData[s.id]).length}
              </span>
              <span className="stat-label">With POCOs</span>
            </div>
            {scanRecency.oldest && (
              <div className="info-stat info-stat--scan">
                <span className="stat-value stat-value--stale" title={scanRecency.oldest.name}>
                  {scanRecency.oldest.name.length > 10 ? scanRecency.oldest.name.slice(0, 9) + '…' : scanRecency.oldest.name}
                </span>
                <span className="stat-label">Oldest Scan · {scanRecency.oldest.label}</span>
              </div>
            )}
            {scanRecency.newest && scanRecency.newest.name !== scanRecency.oldest?.name && (
              <div className="info-stat info-stat--scan">
                <span className="stat-value stat-value--fresh" title={scanRecency.newest.name}>
                  {scanRecency.newest.name.length > 10 ? scanRecency.newest.name.slice(0, 9) + '…' : scanRecency.newest.name}
                </span>
                <span className="stat-label">Newest Scan · {scanRecency.newest.label}</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Corporation filter sidebar */}
      {regionCorps.length > 0 && (
        <div className="corp-filter">
          <div className="corp-filter-header">
            <h3>POCO Owners</h3>
            {selectedCorp && (
              <button 
                className="clear-filter-btn"
                onClick={() => setSelectedCorp(null)}
                title="Clear filter"
              >
                ✕
              </button>
            )}
          </div>
          <div className="corp-list">
            {regionCorps.map(corp => (
              <div
                key={corp.name}
                className={`corp-item ${selectedCorp === corp.name ? 'selected' : ''}`}
                onClick={() => setSelectedCorp(selectedCorp === corp.name ? null : corp.name)}
              >
                <span className="corp-name" title={corp.name}>{corp.name}</span>
                <span className="corp-count">{corp.count}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default RegionMap;
