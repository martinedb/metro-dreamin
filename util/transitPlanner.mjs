function distanceMeters(first, second) {
  const toRadians = degrees => degrees * Math.PI / 180;
  const lat1 = toRadians(first.lat);
  const lat2 = toRadians(second.lat);
  const deltaLat = lat2 - lat1;
  const deltaLng = toRadians(second.lng - first.lng);
  const a = Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function makeNodeId(lineId, stationId) {
  return `${lineId}\u0000${stationId}`;
}

class MinPriorityQueue {
  constructor() {
    this.items = [];
  }

  push(item) {
    this.items.push(item);
    let index = this.items.length - 1;
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      if (this.items[parentIndex].priority <= item.priority) break;
      this.items[index] = this.items[parentIndex];
      index = parentIndex;
    }
    this.items[index] = item;
  }

  pop() {
    if (!this.items.length) return undefined;
    const minimum = this.items[0];
    const last = this.items.pop();
    if (this.items.length) {
      let index = 0;
      while (true) {
        const leftIndex = index * 2 + 1;
        const rightIndex = leftIndex + 1;
        if (leftIndex >= this.items.length) break;
        const childIndex = rightIndex < this.items.length &&
          this.items[rightIndex].priority < this.items[leftIndex].priority
          ? rightIndex
          : leftIndex;
        if (this.items[childIndex].priority >= last.priority) break;
        this.items[index] = this.items[childIndex];
        index = childIndex;
      }
      this.items[index] = last;
    }
    return minimum;
  }

  get size() {
    return this.items.length;
  }
}

export function findTransitJourney(system, origin, destination, options) {
  const stations = system.stations || {};
  const lines = Object.values(system.lines || {});
  const graph = new Map();
  const nodeById = new Map();
  const linesByStation = new Map();

  const getStation = stationId => {
    const station = stations[String(stationId)];
    if (!station) return null;
    const converted = { ...station, lat: Number(station.lat), lng: Number(station.lng) };
    if (!Number.isFinite(converted.lat) || !Number.isFinite(converted.lng)) return null;
    return converted;
  };

  const addNode = (line, stationId) => {
    const id = makeNodeId(line.id, stationId);
    if (!graph.has(id)) {
      graph.set(id, []);
      nodeById.set(id, { lineId: line.id, stationId });
    }
    return id;
  };

  const addEdge = (from, to, minutes) => {
    graph.get(from).push({ to, minutes });
  };

  for (const line of lines) {
    const speed = options.speedForMode(line.mode);
    if (!Number.isFinite(speed) || speed <= 0) continue;

    const route = (line.stationIds || [])
      .map(stationId => {
        const id = String(stationId);
        return { stationId: id, station: getStation(id) };
      });

    for (let index = 0; index < route.length - 1; index++) {
      const from = route[index];
      const to = route[index + 1];
      if (!from.station || !to.station || from.stationId === to.stationId) continue;

      const distanceKm = distanceMeters(from.station, to.station) / 1000;
      const toIsStop = !to.station.isWaypoint && !(line.waypointOverrides || []).includes(to.stationId);
      const minutes = distanceKm / speed + (toIsStop ? options.stationDwellMinutes : 0);
      const fromId = addNode(line, from.stationId);
      const toId = addNode(line, to.stationId);
      addEdge(fromId, toId, minutes);
      addEdge(toId, fromId, minutes);
    }

    const servedStops = new Set(
      route
        .filter(({ stationId, station }) =>
          station &&
          !station.isWaypoint && !(line.waypointOverrides || []).includes(stationId)
        )
        .map(({ stationId }) => stationId)
    );
    for (const stationId of servedStops) {
      addNode(line, stationId);
      const lineIds = linesByStation.get(stationId) || [];
      lineIds.push(line.id);
      linesByStation.set(stationId, lineIds);
    }
  }

  const walkMinutes = meters => meters / 1000 * options.walkingPace / 1.609344;

  for (const [stationId, lineIds] of linesByStation) {
    const transferNodes = lineIds.map(lineId => makeNodeId(lineId, stationId));
    const transferMinutes = options.transferMinutes + options.headwayMinutes / 2;
    for (let fromIndex = 0; fromIndex < transferNodes.length; fromIndex++) {
      for (let toIndex = 0; toIndex < transferNodes.length; toIndex++) {
        if (fromIndex !== toIndex) {
          addEdge(transferNodes[fromIndex], transferNodes[toIndex], transferMinutes);
        }
      }
    }
  }

  for (const interchange of Object.values(system.interchanges || {})) {
    const interchangeNodes = (interchange.stationIds || []).flatMap(stationId => {
      const id = String(stationId);
      const station = getStation(id);
      if (!station) return [];
      return (linesByStation.get(id) || []).map(lineId => ({
        nodeId: makeNodeId(lineId, id),
        stationId: id,
        station
      }));
    });

    for (let fromIndex = 0; fromIndex < interchangeNodes.length; fromIndex++) {
      for (let toIndex = 0; toIndex < interchangeNodes.length; toIndex++) {
        if (fromIndex === toIndex) continue;
        const from = interchangeNodes[fromIndex];
        const to = interchangeNodes[toIndex];
        if (from.stationId === to.stationId) continue;

        addEdge(
          from.nodeId,
          to.nodeId,
          options.transferMinutes +
            options.headwayMinutes / 2 +
            walkMinutes(distanceMeters(from.station, to.station))
        );
      }
    }
  }

  const nearestStops = point => {
    const stops = [];
    for (const [stationId, lineIds] of linesByStation) {
      const station = getStation(stationId);
      if (!station) continue;
      const distance = distanceMeters(point, station);
      if (distance <= options.maxWalkMeters) {
        stops.push({ stationId, station, lineIds, distance });
      }
    }
    return stops;
  };

  const originStops = nearestStops(origin);
  const destinationStops = nearestStops(destination);
  if (!originStops.length || !destinationStops.length) {
    return {
      error: `No transit stop is within ${Math.round(options.maxWalkMeters)} m of the ${!originStops.length ? 'origin' : 'destination'}.`
    };
  }

  const distances = new Map();
  const previous = new Map();
  const queue = new MinPriorityQueue();
  const startInfo = new Map();

  for (const stop of originStops) {
    for (const lineId of stop.lineIds) {
      const nodeId = makeNodeId(lineId, stop.stationId);
      const initialMinutes = walkMinutes(stop.distance) + options.headwayMinutes / 2;
      if (initialMinutes < (distances.get(nodeId) ?? Infinity)) {
        distances.set(nodeId, initialMinutes);
        startInfo.set(nodeId, stop);
        queue.push({ nodeId, priority: initialMinutes });
      }
    }
  }

  while (queue.size) {
    const current = queue.pop();
    if (current.priority !== distances.get(current.nodeId)) continue;

    for (const edge of graph.get(current.nodeId) || []) {
      const nextDistance = current.priority + edge.minutes;
      if (nextDistance < (distances.get(edge.to) ?? Infinity)) {
        distances.set(edge.to, nextDistance);
        previous.set(edge.to, current.nodeId);
        queue.push({ nodeId: edge.to, priority: nextDistance });
      }
    }
  }

  let destinationNode;
  let destinationStop;
  let totalMinutes = Infinity;
  for (const stop of destinationStops) {
    for (const lineId of stop.lineIds) {
      const nodeId = makeNodeId(lineId, stop.stationId);
      const minutes = (distances.get(nodeId) ?? Infinity) + walkMinutes(stop.distance);
      if (minutes < totalMinutes) {
        destinationNode = nodeId;
        destinationStop = stop;
        totalMinutes = minutes;
      }
    }
  }
  if (!destinationNode || !Number.isFinite(totalMinutes)) {
    return { error: 'No connected transit route was found between the selected addresses.' };
  }

  const nodeIds = [];
  let currentNode = destinationNode;
  while (currentNode) {
    nodeIds.push(currentNode);
    currentNode = previous.get(currentNode);
  }
  nodeIds.reverse();

  const legs = [];
  for (const nodeId of nodeIds) {
    const node = nodeById.get(nodeId);
    const station = getStation(node.stationId);
    const line = system.lines[node.lineId];
    const previousLeg = legs[legs.length - 1];

    if (!previousLeg || previousLeg.lineId !== node.lineId) {
      legs.push({
        lineId: node.lineId,
        lineName: line?.name || `Line ${node.lineId}`,
        lineColor: line?.color,
        stationIds: [],
        stations: []
      });
    }

    const currentLeg = legs[legs.length - 1];
    if (!station.isWaypoint &&
        currentLeg.stationIds[currentLeg.stationIds.length - 1] !== node.stationId) {
      currentLeg.stationIds.push(node.stationId);
      currentLeg.stations.push(station.name || `Station ${station.id}`);
    }
  }

  const displayLegs = legs.map(({ stationIds, ...leg }) => leg);
  const transfers = Math.max(0, legs.length - 1);
  const firstNode = nodeById.get(nodeIds[0]);
  const firstStation = getStation(firstNode.stationId);
  const arrivalAt = new Date(options.arrivalBy);
  const departureAt = new Date(arrivalAt.getTime() - totalMinutes * 60000);

  return {
    totalMinutes,
    departureAt,
    arrivalAt,
    originWalkMeters: startInfo.get(nodeIds[0])?.distance || 0,
    destinationWalkMeters: destinationStop.distance,
    transfers,
    legs: displayLegs,
    startStationName: firstStation.name || `Station ${firstStation.id}`
  };
}
