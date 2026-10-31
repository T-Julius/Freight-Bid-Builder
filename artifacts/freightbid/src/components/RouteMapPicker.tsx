import { useEffect, useRef, useState, type FormEvent } from "react";
import L from "leaflet";
import type { LatLngTuple, Map as LeafletMap, Marker, Polyline } from "leaflet";
import { MapPin } from "lucide-react";
import "leaflet/dist/leaflet.css";

export type RoutePoint = { name: string; lat: number; lng: number };

type PlaceResult = {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
};

type Props = {
  pickup: RoutePoint;
  dropoff: RoutePoint;
  onPickupChange: (point: RoutePoint) => void;
  onDropoffChange: (point: RoutePoint) => void;
};

const ZIMBABWE_BOUNDS = { south: -22.5, north: -15.4, west: 25.1, east: 33.1 };
const inZimbabwe = (lat: number, lng: number) =>
  lat >= ZIMBABWE_BOUNDS.south && lat <= ZIMBABWE_BOUNDS.north &&
  lng >= ZIMBABWE_BOUNDS.west && lng <= ZIMBABWE_BOUNDS.east;

function markerIcon(kind: "pickup" | "dropoff") {
  return L.divIcon({
    className: "route-marker-shell",
    html: `<span class="route-marker route-marker-${kind}">${kind === "pickup" ? "A" : "B"}</span>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  });
}

export default function RouteMapPicker({ pickup, dropoff, onPickupChange, onDropoffChange }: Props) {
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const activePointRef = useRef<"pickup" | "dropoff">("pickup");
  const pickupMarker = useRef<Marker | null>(null);
  const dropoffMarker = useRef<Marker | null>(null);
  const routeLine = useRef<Polyline | null>(null);
  const [activePoint, setActivePoint] = useState<"pickup" | "dropoff">("pickup");
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [mapMessage, setMapMessage] = useState("");
  const [roadDistance, setRoadDistance] = useState<number | null>(null);
  const [routing, setRouting] = useState(false);
  activePointRef.current = activePoint;

  useEffect(() => {
    if (!mapElement.current || mapRef.current) return;
    const map = L.map(mapElement.current, { zoomControl: false, preferCanvas: true })
      .setView([-19.1, 29.8], 6);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    mapRef.current = map;
    map.on("click", event => {
      const { lat, lng } = event.latlng;
      if (!inZimbabwe(lat, lng)) {
        setMapMessage("Choose a point inside Zimbabwe.");
        return;
      }
      setMapMessage("");
      const point = {
        name: `Map pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
      };
      if (activePointRef.current === "pickup") onPickupChange(point);
      else onDropoffChange(point);
    });
    window.setTimeout(() => map.invalidateSize(), 0);
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [onPickupChange, onDropoffChange]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const pickupPosition: LatLngTuple = [pickup.lat, pickup.lng];
    const dropoffPosition: LatLngTuple = [dropoff.lat, dropoff.lng];
    if (!pickupMarker.current) pickupMarker.current = L.marker(pickupPosition, { icon: markerIcon("pickup") }).addTo(map);
    else pickupMarker.current.setLatLng(pickupPosition);
    if (!dropoffMarker.current) dropoffMarker.current = L.marker(dropoffPosition, { icon: markerIcon("dropoff") }).addTo(map);
    else dropoffMarker.current.setLatLng(dropoffPosition);
    map.fitBounds(L.latLngBounds(pickupPosition, dropoffPosition).pad(0.2), { maxZoom: 8, animate: true });
  }, [pickup.lat, pickup.lng, dropoff.lat, dropoff.lng]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setRouting(true);
    setRoadDistance(null);
    const url = `https://router.project-osrm.org/route/v1/driving/${pickup.lng},${pickup.lat};${dropoff.lng},${dropoff.lat}?overview=full&geometries=geojson&steps=false`;
    fetch(url, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error("Road routing is temporarily unavailable.");
        return response.json();
      })
      .then(data => {
        const route = data.routes?.[0];
        if (!route) throw new Error("No drivable road route was found between these points.");
        if (cancelled) return;
        const coordinates = route.geometry.coordinates.map(([lng, lat]: [number, number]) => [lat, lng] as LatLngTuple);
        if (routeLine.current) routeLine.current.remove();
        if (mapRef.current) {
          routeLine.current = L.polyline(coordinates, {
            color: "#e8a400",
            weight: 5,
            opacity: 0.92,
            lineCap: "round",
            lineJoin: "round",
          }).addTo(mapRef.current);
          routeLine.current.bringToBack();
        }
        setRoadDistance(Math.round(route.distance / 100) / 10);
        setMapMessage("");
      })
      .catch(error => {
        if (!cancelled && error.name !== "AbortError") {
          setMapMessage(error instanceof Error ? error.message : "Road routing is temporarily unavailable.");
        }
      })
      .finally(() => { if (!cancelled) setRouting(false); });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [pickup.lat, pickup.lng, dropoff.lat, dropoff.lng]);

  const searchPlaces = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (search.trim().length < 2) {
      setMapMessage("Enter at least two letters to search.");
      return;
    }
    setSearching(true);
    setMapMessage("");
    setResults([]);
    try {
      const url = new URL("https://nominatim.openstreetmap.org/search");
      url.search = new URLSearchParams({
        format: "jsonv2",
        countrycodes: "zw",
        limit: "5",
        q: search.trim(),
      }).toString();
      const response = await fetch(url, { headers: { "Accept-Language": "en" } });
      if (!response.ok) throw new Error("Place search is temporarily unavailable.");
      const places = (await response.json() as PlaceResult[]).filter(place => inZimbabwe(Number(place.lat), Number(place.lon)));
      setResults(places);
      if (!places.length) setMapMessage("No matching places in Zimbabwe. Try a nearby town or click the map.");
    } catch (error) {
      setMapMessage(error instanceof Error ? error.message : "Place search is temporarily unavailable.");
    } finally {
      setSearching(false);
    }
  };

  const choosePlace = (place: PlaceResult) => {
    const point = { name: place.display_name.split(",").slice(0, 3).join(",").trim(), lat: Number(place.lat), lng: Number(place.lon) };
    if (activePoint === "pickup") onPickupChange(point);
    else onDropoffChange(point);
    setResults([]);
    setSearch("");
    setMapMessage("");
    mapRef.current?.setView([point.lat, point.lng], 12, { animate: true });
  };

  return <section className="route-picker" aria-label="Zimbabwe route map">
    <div className="route-picker-head">
      <div><b>Set your route on the map</b><small>Search a Zimbabwean place or tap a point to position it.</small></div>
      <span className="map-country-tag">ZIMBABWE</span>
    </div>
    <form className="place-search" onSubmit={searchPlaces}>
      <input aria-label="Search Zimbabwe places" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search a town, address or landmark" />
      <button type="submit" className="button button-outline" disabled={searching}>{searching ? "Searching…" : "Search"}</button>
    </form>
    {results.length > 0 && <div className="place-results" role="listbox" aria-label="Place search results">
      {results.map(place => <button key={place.place_id} type="button" role="option" onClick={() => choosePlace(place)}>
        <MapPin size={15} /><span>{place.display_name}</span>
      </button>)}
    </div>}
    <div className="route-selectors">
      <button type="button" className={`route-selector ${activePoint === "pickup" ? "active" : ""}`} onClick={() => setActivePoint("pickup")}>
        <i className="selector-dot pickup" /><span><small>COLLECTION · A</small><b>{pickup.name}</b></span>
      </button>
      <button type="button" className={`route-selector ${activePoint === "dropoff" ? "active" : ""}`} onClick={() => setActivePoint("dropoff")}>
        <i className="selector-dot dropoff" /><span><small>DELIVERY · B</small><b>{dropoff.name}</b></span>
      </button>
    </div>
    <div className="route-map" ref={mapElement} aria-label="Map of Zimbabwe; click to set the selected route point" />
    <div className="route-map-foot">
      <span>{routing ? "Finding drivable road route…" : roadDistance !== null ? `${roadDistance} km by road` : "Road distance unavailable"}</span>
      <span>Tap map to set {activePoint === "pickup" ? "collection" : "delivery"}</span>
    </div>
    {mapMessage && <p className="map-message" role="status">{mapMessage}</p>}
    <p className="map-attribution">Map data © OpenStreetMap contributors · Route distances from OSRM</p>
  </section>;
}
