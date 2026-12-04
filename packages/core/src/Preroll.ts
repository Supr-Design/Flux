// Direct-sold linear video creative. The content element stays attached to its engine.
export function playPreroll(
  content: HTMLVideoElement,
  src: string,
  signal: AbortSignal,
): Promise<"ended" | "failed" | "cancelled"> {
  const host = content.parentElement;
  if (!host || signal.aborted) return Promise.resolve("cancelled");
  const positioned = getComputedStyle(host).position === "static";
  const previousPosition = host.style.position;
  if (positioned) host.style.position = "relative";
  const layer = document.createElement("div");
  layer.style.cssText =
    "position:absolute;inset:0;z-index:100;background:black;color:white";
  const ad = document.createElement("video");
  ad.style.cssText = "width:100%;height:100%;object-fit:contain";
  ad.playsInline = true;
  ad.muted = content.muted;
  ad.volume = content.volume;
  ad.controls = true;
  ad.setAttribute("aria-label", "Advertisement");
  const label = document.createElement("span");
  label.textContent = "Advertisement";
  label.style.cssText =
    "position:absolute;top:12px;left:12px;background:#151515;padding:4px 8px;font:13px sans-serif;pointer-events:none";
  layer.append(ad, label);
  host.append(layer);
  return new Promise((resolve) => {
    let settled = false;
    let timer: number;
    const finish = (result: "ended" | "failed" | "cancelled") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      ad.onended = ad.onerror = ad.onwaiting = ad.onplaying = null;
      ad.pause();
      ad.removeAttribute("src");
      ad.load();
      layer.remove();
      if (positioned) host.style.position = previousPosition;
      resolve(result);
    };
    const cancel = () => finish("cancelled");
    const armTimeout = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => finish("failed"), 10000);
    };
    ad.onended = () => finish("ended");
    ad.onerror = () => finish("failed");
    ad.onwaiting = armTimeout;
    ad.onplaying = () => clearTimeout(timer);
    signal.addEventListener("abort", cancel, { once: true });
    armTimeout();
    ad.src = src;
    ad.play().catch(() => finish("failed"));
  });
}
