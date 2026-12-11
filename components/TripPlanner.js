import React, { useEffect, useState } from 'react';
import mapboxgl from 'mapbox-gl';

import { MILES_TO_METERS_MULTIPLIER, WALKING_PACE } from '/util/constants.js';
import { getMode } from '/util/helpers.js';
import { findTransitJourney } from '/util/transitPlanner.mjs';

const GEOCODING_BASEURL = 'https://api.mapbox.com/geocoding/v5/mapbox.places';
const DEFAULT_HEADWAY_MINUTES = 10;
const DEFAULT_TRANSFER_MINUTES = 5;
const DEFAULT_MAX_WALK_METERS = Math.round(0.5 * MILES_TO_METERS_MULTIPLIER / 100) * 100;
const DEFAULT_STATION_DWELL_MINUTES = 0.5;

function getDefaultArrivalTime() {
  const date = new Date(Date.now() + 60 * 60 * 1000);
  date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5, 0, 0);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

async function geocodeAddress(address) {
  const token = mapboxgl.accessToken;
  if (!token) throw new Error('Address lookup is unavailable because the Mapbox token is missing.');

  const url = `${GEOCODING_BASEURL}/${encodeURIComponent(address)}.json?limit=1&access_token=${encodeURIComponent(token)}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Address lookup failed (${response.status}).`);

  const data = await response.json();
  const center = data.features?.[0]?.center;
  if (!Array.isArray(center) || center.length < 2 ||
      !Number.isFinite(center[0]) || !Number.isFinite(center[1])) {
    throw new Error(`Could not find an address match for “${address}”.`);
  }
  return { lng: center[0], lat: center[1] };
}

export function TripPlanner({ system }) {
  const [collapsed, setCollapsed] = useState(true);
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [arrivalBy, setArrivalBy] = useState('');
  const [headwayMinutes, setHeadwayMinutes] = useState(DEFAULT_HEADWAY_MINUTES);
  const [transferMinutes, setTransferMinutes] = useState(DEFAULT_TRANSFER_MINUTES);
  const [maxWalkMeters, setMaxWalkMeters] = useState(DEFAULT_MAX_WALK_METERS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [journey, setJourney] = useState(null);

  useEffect(() => {
    setArrivalBy(getDefaultArrivalTime());
  }, []);

  const handleSubmit = async event => {
    event.preventDefault();
    setError('');
    setJourney(null);

    if (!origin.trim() || !destination.trim()) {
      setError('Enter both a starting address and a destination.');
      return;
    }
    if (!arrivalBy || !Number.isFinite(new Date(arrivalBy).getTime())) {
      setError('Choose a valid arrival time.');
      return;
    }

    setLoading(true);
    try {
      const [originPoint, destinationPoint] = await Promise.all([
        geocodeAddress(origin.trim()),
        geocodeAddress(destination.trim())
      ]);
      const result = findTransitJourney(system, originPoint, destinationPoint, {
        arrivalBy: new Date(arrivalBy),
        headwayMinutes: Number(headwayMinutes),
        transferMinutes: Number(transferMinutes),
        maxWalkMeters: Number(maxWalkMeters),
        walkingPace: WALKING_PACE,
        stationDwellMinutes: DEFAULT_STATION_DWELL_MINUTES,
        speedForMode: mode => getMode(mode).speed
      });
      if (result.error) {
        setError(result.error);
      } else {
        setJourney(result);
      }
    } catch (requestError) {
      console.error('Error planning transit journey:', requestError);
      setError(requestError.message || 'The journey could not be calculated.');
    } finally {
      setLoading(false);
    }
  };

  const formatTime = date => date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return (
    <section className={`TripPlanner${collapsed ? ' TripPlanner--collapsed' : ''}`}
             aria-label="Hypothetical transit trip planner">
      <header className="TripPlanner-header">
        <h2>Trip planner</h2>
        <button type="button"
                aria-expanded={!collapsed}
                aria-label={collapsed ? 'Expand trip planner' : 'Collapse trip planner'}
                onClick={() => setCollapsed(value => !value)}>
          {collapsed ? '+' : '−'}
        </button>
      </header>

      {!collapsed && (
        <div className="TripPlanner-body">
          <p className="TripPlanner-disclaimer">
            Estimated trips use your map’s lines and mode speeds, not real schedules. Address lookups are sent to Mapbox.
          </p>
          <form onSubmit={handleSubmit}>
            <label>
              From
              <input value={origin} onChange={event => setOrigin(event.target.value)}
                     autoComplete="street-address" maxLength={200} required />
            </label>
            <label>
              To
              <input value={destination} onChange={event => setDestination(event.target.value)}
                     autoComplete="street-address" maxLength={200} required />
            </label>
            <label>
              Arrive by
              <input type="datetime-local" value={arrivalBy}
                     onChange={event => setArrivalBy(event.target.value)} required />
            </label>
            <div className="TripPlanner-options">
              <label>
                Headway (min)
                <input type="number" min="1" max="120" value={headwayMinutes}
                       onChange={event => setHeadwayMinutes(event.target.value)} required />
              </label>
              <label>
                Transfer (min)
                <input type="number" min="0" max="60" value={transferMinutes}
                       onChange={event => setTransferMinutes(event.target.value)} required />
              </label>
              <label>
                Max walk (m)
                <input type="number" min="100" max="5000" step="100" value={maxWalkMeters}
                       onChange={event => setMaxWalkMeters(event.target.value)} required />
              </label>
            </div>
            <button type="submit" disabled={loading}>
              {loading ? 'Planning…' : 'Find estimated trip'}
            </button>
          </form>

          {error && <p className="TripPlanner-error" role="alert">{error}</p>}

          {journey && (
            <div className="TripPlanner-result" aria-live="polite">
              <strong>{Math.ceil(journey.totalMinutes)} min · {journey.transfers} transfer{journey.transfers === 1 ? '' : 's'}</strong>
              <p>Leave at {formatTime(journey.departureAt)} · arrive by {formatTime(journey.arrivalAt)}</p>
              <p>Walk about {Math.round(journey.originWalkMeters)} m to {journey.startStationName}, then {Math.round(journey.destinationWalkMeters)} m to your destination.</p>
              <ol>
                {journey.legs.map((leg, index) => (
                  <li key={`${leg.lineId}-${index}`}>
                    <span className="TripPlanner-lineSwatch"
                          style={{ backgroundColor: /^#[0-9a-f]{6}$/i.test(leg.lineColor || '') ? leg.lineColor : '#777' }}
                          aria-hidden="true" />
                    <span>
                      <strong>{leg.lineName}</strong>
                      {leg.stations.length > 0 && <span className="TripPlanner-stops">{leg.stations.join(' → ')}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
