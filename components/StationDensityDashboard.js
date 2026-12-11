import React, { useMemo, useState } from 'react';

const RANKING_LIMIT = 10;

function getDensityScore(station) {
  const value = station.densityInfo?.density;
  if (value === null || value === undefined || value === '') return undefined;
  const score = Number(value);
  return Number.isFinite(score) ? score : undefined;
}

export function StationDensityDashboard({ system, onStationSelect }) {
  const [view, setView] = useState('ranking');
  const [collapsed, setCollapsed] = useState(false);

  const { rankedStations, opportunities, scoredCount, stationCount } = useMemo(() => {
    const lineIdsByStation = new Map();
    for (const line of Object.values(system.lines || {})) {
      for (const stationId of new Set(line.stationIds || [])) {
        if ((line.waypointOverrides || []).includes(stationId)) continue;
        const station = system.stations?.[stationId];
        if (!station || station.isWaypoint) continue;

        const lineIds = lineIdsByStation.get(stationId) || [];
        lineIds.push(line.id);
        lineIdsByStation.set(stationId, lineIds);
      }
    }

    const stations = Object.values(system.stations || {})
      .filter(station => station && !station.isWaypoint)
      .map(station => ({
        ...station,
        densityScore: getDensityScore(station),
        lineIds: lineIdsByStation.get(station.id) || []
      }));

    const ranked = stations.slice().sort((a, b) => {
      const aScored = Number.isFinite(a.densityScore);
      const bScored = Number.isFinite(b.densityScore);
      if (aScored !== bScored) return aScored ? -1 : 1;
      if (aScored && a.densityScore !== b.densityScore) return b.densityScore - a.densityScore;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    const suggested = stations
      .filter(station => Number.isFinite(station.densityScore))
      .map(station => ({
        ...station,
        opportunityScore: station.densityScore / (station.lineIds.length + 1)
      }))
      .sort((a, b) =>
        b.opportunityScore - a.opportunityScore ||
        b.densityScore - a.densityScore ||
        String(a.name || '').localeCompare(String(b.name || ''))
      );

    return {
      rankedStations: ranked.slice(0, RANKING_LIMIT),
      opportunities: suggested.slice(0, RANKING_LIMIT),
      scoredCount: stations.filter(station => Number.isFinite(station.densityScore)).length,
      stationCount: stations.length
    };
  }, [system.lines, system.stations]);

  const items = view === 'ranking' ? rankedStations : opportunities;

  return (
    <section className={`StationDensityDashboard${collapsed ? ' StationDensityDashboard--collapsed' : ''}`}
             aria-label="Station density dashboard">
      <header className="StationDensityDashboard-header">
        <h2>Station density</h2>
        <button type="button"
                aria-expanded={!collapsed}
                aria-label={collapsed ? 'Expand station density dashboard' : 'Collapse station density dashboard'}
                onClick={() => setCollapsed(value => !value)}>
          {collapsed ? '+' : '−'}
        </button>
      </header>

      {!collapsed && (
        <div className="StationDensityDashboard-body">
          <div className="StationDensityDashboard-tabs" role="group" aria-label="Dashboard view">
            <button type="button" aria-pressed={view === 'ranking'} onClick={() => setView('ranking')}>
              Top density
            </button>
            <button type="button" aria-pressed={view === 'opportunities'} onClick={() => setView('opportunities')}>
              Opportunities
            </button>
          </div>

          <p className="StationDensityDashboard-note">
            {view === 'ranking'
              ? 'MetroDreamin’ population and employment density estimates.'
              : 'Heuristic: high-density stations served by fewer lines are surfaced first; no ridership increase is guaranteed.'}
          </p>

          <ol className="StationDensityDashboard-list" aria-live="polite">
            {items.map((station, index) => {
              const densityScore = getDensityScore(station);
              const lines = station.lineIds
                .map(lineId => system.lines?.[lineId]?.name)
                .filter(Boolean);

              return (
                <li key={station.id} className={!Number.isFinite(densityScore) ? 'is-pending' : ''}>
                  <span className="StationDensityDashboard-rank">
                    {Number.isFinite(densityScore) ? `${index + 1}.` : '–'}
                  </span>
                  <button type="button"
                          className="StationDensityDashboard-station"
                          onClick={() => onStationSelect(station.id)}>
                    <span className="StationDensityDashboard-name">
                      {station.name || `Station ${station.id}`}
                    </span>
                    <span className="StationDensityDashboard-lines">
                      {lines.length ? lines.join(', ') : 'No mapped line serves this station'}
                    </span>
                  </button>
                  <strong className="StationDensityDashboard-score">
                    {Number.isFinite(densityScore) ? Math.round(densityScore).toLocaleString() : 'Pending'}
                  </strong>
                </li>
              );
            })}
            {!items.length && (
              <li className="StationDensityDashboard-empty">
                {view === 'opportunities'
                  ? 'Open station details to load density estimates.'
                  : 'No stations are available in this map.'}
              </li>
            )}
          </ol>

          <p className="StationDensityDashboard-status" role="status">
            {view === 'ranking'
              ? `${scoredCount} of ${stationCount} stations have density estimates. Open a station to load its statistics.`
              : 'Suggestions use existing station estimates and route coverage only; they do not simulate the site’s overall score.'}
          </p>
        </div>
      )}
    </section>
  );
}
