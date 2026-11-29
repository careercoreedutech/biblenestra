// Native frame for EmbedViewer: a WebView hosting the provider's official embed in an iframe
// (an https baseUrl gives the embed a proper origin/referrer). Fills its parent.
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import { facebookPluginAt, isFacebookPluginSrc } from '../api/embeds';

const ORIGIN = 'https://biblenestra.app';
const page = (src, vertical) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden;display:flex;align-items:center;justify-content:center}
iframe{border:0;width:100%;height:100%}${vertical ? 'iframe{max-width:56.25vh}' : ''}</style></head>
<body><iframe src="${src.replace(/"/g, '&quot;')}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></body></html>`;

export default function EmbedFrame({ embedUrl, vertical, onFail }) {
  // Facebook's plugin is sized to the measured width (its WebView waits for the first layout, so it loads once)
  const fb = isFacebookPluginSrc(embedUrl);
  const [width, setWidth] = useState(0);
  const onLayout = (e) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w !== width) setWidth(w);
  };
  const src = fb && width > 0 ? facebookPluginAt(embedUrl, width) : embedUrl;
  const source = useMemo(() => ({ html: page(src, vertical), baseUrl: ORIGIN }), [src, vertical]);
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }} onLayout={fb ? onLayout : undefined}>
      {!fb || width > 0 ? (
        <WebView
          source={source}
          style={{ flex: 1, backgroundColor: '#000' }}
          allowsInlineMediaPlayback
          allowsFullscreenVideo
          mediaPlaybackRequiresUserAction={false}
          javaScriptEnabled
          domStorageEnabled
          setSupportMultipleWindows={false}
          originWhitelist={['*']}
          onError={() => onFail && onFail()}
        />
      ) : null}
    </View>
  );
}
