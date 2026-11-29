// PLANS ON RETURN: flows that leave the app on purpose (a checkout page, the photo or file picker) call
// markExternalTrip() first, so coming back from them does not open the subscription page. The mark covers ONE return.
let until = 0;
export function markExternalTrip(ms = 30 * 60 * 1000) { until = Date.now() + ms; }
/** The flow came back: keep a short grace so the same return is still covered. */
export function endExternalTrip() { until = Date.now() + 3000; }
/** True when this return belongs to a marked trip. Consumes the mark. */
export function consumeExternalTrip() {
  const hit = Date.now() < until;
  until = 0;
  return hit;
}
