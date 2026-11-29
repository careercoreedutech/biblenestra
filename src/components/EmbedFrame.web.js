// Web frame for EmbedViewer: the provider's official embed in a plain <iframe>, filling its parent.
import React, { useState } from 'react';
import { View } from 'react-native';
import { facebookPluginAt, isFacebookPluginSrc } from '../api/embeds';

export default function EmbedFrame({ embedUrl, vertical }) {
  // Facebook's plugin is sized to the measured width; the iframe waits for the first layout
  const fb = isFacebookPluginSrc(embedUrl);
  const [width, setWidth] = useState(0);
  const onLayout = (e) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w !== width) setWidth(w);
  };
  const src = fb && width > 0 ? facebookPluginAt(embedUrl, width) : embedUrl;
  return (
    <View onLayout={fb ? onLayout : undefined} style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
      {!fb || width > 0 ? React.createElement('iframe', {
        src,
        title: 'Embedded video',
        allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
        allowFullScreen: true,
        referrerPolicy: 'strict-origin-when-cross-origin',
        style: { border: 0, width: '100%', height: '100%', maxWidth: vertical ? 'min(100%, 56.25vh)' : undefined, background: '#000' },
      }) : null}
    </View>
  );
}
