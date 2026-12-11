import assert from 'node:assert/strict';
import test from 'node:test';

import { findTransitJourney } from './transitPlanner.mjs';

const options = {
  arrivalBy: new Date('2026-01-01T12:00:00Z'),
  headwayMinutes: 10,
  transferMinutes: 5,
  maxWalkMeters: 100,
  walkingPace: 20,
  stationDwellMinutes: 0.5,
  speedForMode: () => 1
};

function makeStation(id, lng, name = id) {
  return { id, name, lat: '0', lng: String(lng) };
}

test('finds a route along the mapped line and returns arrival-based times', () => {
  const system = {
    stations: {
      A: makeStation('A', 0),
      B: makeStation('B', 0.01),
      C: makeStation('C', 0.02)
    },
    lines: {
      L1: { id: 'L1', name: 'Local', mode: 'BUS', color: '#112233', stationIds: ['A', 'B', 'C'] }
    }
  };

  const result = findTransitJourney(
    system,
    { lat: 0, lng: 0 },
    { lat: 0, lng: 0.02 },
    options
  );

  assert.equal(result.transfers, 0);
  assert.equal(result.legs.length, 1);
  assert.deepEqual(result.legs[0].stations, ['A', 'B', 'C']);
  assert.equal(result.arrivalAt.toISOString(), '2026-01-01T12:00:00.000Z');
  assert.ok(result.departureAt < result.arrivalAt);
  assert.ok(result.totalMinutes > 8 && result.totalMinutes < 9);
  assert.equal(system.stations.A.lng, '0');
});

test('routes between distinct stations connected by an interchange', () => {
  const system = {
    stations: {
      A: makeStation('A', 0),
      B: makeStation('B', 0.01),
      C: makeStation('C', 0.0105),
      D: makeStation('D', 0.02)
    },
    lines: {
      L1: { id: 'L1', name: 'Local', mode: 'BUS', stationIds: ['A', 'B'] },
      L2: { id: 'L2', name: 'Rapid', mode: 'RAPID', stationIds: ['C', 'D'] }
    },
    interchanges: {
      I1: { id: 'I1', stationIds: ['B', 'C'] }
    }
  };

  const result = findTransitJourney(
    system,
    { lat: 0, lng: 0 },
    { lat: 0, lng: 0.02 },
    options
  );

  assert.equal(result.transfers, 1);
  assert.deepEqual(result.legs.map(leg => leg.lineName), ['Local', 'Rapid']);
  assert.equal(result.legs[0].stations.at(-1), 'B');
  assert.equal(result.legs[1].stations[0], 'C');
});

test('does not bridge a missing station coordinate', () => {
  const system = {
    stations: {
      A: makeStation('A', 0),
      B: makeStation('B', 0.02)
    },
    lines: {
      L1: { id: 'L1', name: 'Line', mode: 'BUS', stationIds: ['A', 'missing', 'B'] }
    }
  };

  const result = findTransitJourney(
    system,
    { lat: 0, lng: 0 },
    { lat: 0, lng: 0.02 },
    options
  );

  assert.match(result.error, /No connected transit route/);
});
