import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';

const MapView = ({ children, style, initialRegion }) => {
  const mapHtml = useMemo(() => {
    // Extracting marker and path data from children for the web engine
    const markers = [];
    const circles = [];
    const polylines = [];

    const processChildren = (childrenArray) => {
      React.Children.forEach(childrenArray, (child) => {
        if (!child) return;
        
        // Handle Fragments
        if (child.type === React.Fragment) {
          processChildren(child.props.children);
          return;
        }

        // Marker detection
        if (child.props.coordinate) {
          let iconSymbol = child.props.icon || null;
          if (!iconSymbol && child.props.title) {
            if (child.props.title.includes('Girl') || child.props.title.includes('Victim') || child.props.title.includes('RESCUE')) iconSymbol = '👧';
            else if (child.props.title.includes('Cop') || child.props.title.includes('Helper') || child.props.title.includes('You')) iconSymbol = '👮‍♂️';
            else if (child.props.title.includes('Turn') || child.props.title.includes('Sharp') || child.props.title.includes('🛞')) iconSymbol = '🛞';
            else iconSymbol = '⚠️';
          }
          if (!iconSymbol) iconSymbol = '⚠️';

          markers.push({
            lat: child.props.coordinate.latitude,
            lng: child.props.coordinate.longitude,
            title: child.props.title || 'Danger Zone',
            icon: iconSymbol
          });
        }
        
        // Circle (Red Zones) detection
        if (child.props.radius && child.props.center) {
          circles.push({
            lat: child.props.center.latitude,
            lng: child.props.center.longitude,
            radius: child.props.radius,
            color: child.props.strokeColor || '#ff0000'
          });
        }
        
        // Polyline/Polygon detection
        if (child.props.coordinates && !child.props.radius && child.props.coordinates.length > 0) {
          polylines.push({
            path: child.props.coordinates,
            color: child.props.strokeColor || '#ff0000',
            weight: child.props.strokeWidth || 5
          });
        }
      });
    };

    processChildren(children);

    const lat = initialRegion?.latitude || 16.05;
    const lng = initialRegion?.longitude || 73.65;

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
        <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
        <style>
          body { margin: 0; padding: 0; background: #fff; }
          #map { height: 100vh; width: 100vw; background: #f0f0f0; }
          .leaflet-container { background: #f0f0f0 !important; }
        </style>
      </head>
      <body>
        <div id="map"></div>
        <script>
          const map = L.map('map').setView([${lat}, ${lng}], 11);
          
          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; CHETNA Sindhudurg'
          }).addTo(map);

          const markers = ${JSON.stringify(markers)};
          const circles = ${JSON.stringify(circles)};
          const polylines = ${JSON.stringify(polylines)};

          circles.forEach(c => {
            L.circle([c.lat, c.lng], {
              color: c.color,
              fillColor: c.color,
              fillOpacity: 0.3,
              radius: c.radius
            }).addTo(map);
          });

          polylines.forEach(p => {
            L.polyline(p.path.map(pt => [pt.latitude, pt.longitude]), {
              color: p.color,
              weight: 5,
              opacity: 0.8
            }).addTo(map);
          });

          markers.forEach(m => {
            var bgColor = '#EF4444';
            if (m.icon === '👧' || (m.icon && m.icon.indexOf('👧') >= 0)) bgColor = '#FF1744';
            else if (m.icon === '👮‍♂️' || (m.icon && m.icon.indexOf('👮') >= 0)) bgColor = '#3B82F6';
            else if (m.icon === '🛞' || (m.icon && m.icon.indexOf('🛞') >= 0)) bgColor = '#F59E0B';

            var customIcon = L.divIcon({
              html: '<div style="background:' + bgColor + ';color:#fff;width:38px;height:38px;border-radius:50%;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-size:20px;box-shadow:0 3px 8px rgba(0,0,0,0.4)">' + (m.icon || '⚠️') + '</div>',
              className: 'custom-avatar-marker',
              iconSize: [38, 38],
              iconAnchor: [19, 19]
            });
            L.marker([m.lat, m.lng], { icon: customIcon }).addTo(map).bindPopup(m.title || 'Danger Zone');
          });
        </script>
      </body>
      </html>
    `;
  }, [children, initialRegion]);

  return (
    <View style={[style, { overflow: 'hidden', borderRadius: 20 }]}>
      <iframe 
        srcDoc={mapHtml} 
        style={{ width: '100%', height: '100%', border: 'none' }}
        title="Sindhudurg Live Map"
      />
    </View>
  );
};

const Marker = ({ children }) => children || null;
const Circle = () => null;
const Polyline = () => null;
const Polygon = () => null;

export default MapView;
export { Marker, Circle, Polyline, Polygon };
