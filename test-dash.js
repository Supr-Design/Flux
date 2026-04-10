const { chromium } = require('@playwright/test');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  
  await page.setContent(`
    <html>
    <body>
      <video id="vid" controls></video>
      <script src="https://cdn.dashjs.org/v5.1.1/dash.all.min.js"></script>
      <script>
        window.start = async () => {
          const player = dashjs.MediaPlayer().create();
          player.initialize(document.querySelector("#vid"), "https://cdn.bitmovin.com/content/assets/art-of-motion-dash-hls-progressive/mpds/f08e80da-bf1d-4e3d-8899-f0f6155f6efa.mpd", false);
          
          return new Promise(resolve => {
            player.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
               setTimeout(() => {
                 const bitrates = player.getBitrateInfoListFor('video');
                 const tracks = player.getTracksFor('video');
                 window._dash_info = { bitrates, tracks };
                 resolve(window._dash_info);
               }, 2000);
            });
          });
        };
      </script>
    </body>
    </html>
  `);
  
  const result = await page.evaluate(async () => {
    return await window.start();
  });
  
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
})();
