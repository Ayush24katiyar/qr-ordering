// Hinglish: table QR print karne ke liye chhota popup window banata hai (koi library nahi).
// Table ka naam/area admin ka daala hua text hai, isliye HTML me daalne se pehle escape karna zaroori hai.

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface TableQrPrintInput {
  tableName: string;
  area: string | null;
  qrUrl: string;
  guestUrl: string;
  restaurantName?: string;
}

/**
 * Popup block ho gaya to false return karta hai (caller ko message dikhana chahiye).
 * QR image load fail ho ya atak jaye to popup hang nahi hota: error message dikha ke bhi print dialog kholta hai.
 */
export function printTableQr(input: TableQrPrintInput): boolean {
  const win = window.open("", "_blank", "width=460,height=700");
  if (!win) return false;

  const name = escapeHtml(input.tableName);
  const area = input.area ? escapeHtml(input.area) : "";
  const qrUrl = escapeHtml(input.qrUrl);
  const guestUrl = escapeHtml(input.guestUrl);
  const restaurant = input.restaurantName ? escapeHtml(input.restaurantName) : "";
  const title = `QR · ${input.restaurantName ? `${input.restaurantName} · ` : ""}${input.tableName}`;

  win.document.write(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: ui-sans-serif, system-ui, "Segoe UI", Roboto, Arial, sans-serif; color: #111; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; }
  .card { width: 340px; border: 3px solid #111; border-radius: 20px; padding: 28px 24px 24px; text-align: center; }
  .restaurant { font-size: 13px; letter-spacing: 0.08em; text-transform: uppercase; color: #555; margin: 0 0 6px; }
  h1 { font-size: 40px; line-height: 1.05; margin: 0; font-weight: 800; }
  .area { font-size: 15px; color: #555; margin: 6px 0 0; }
  #qr { width: 260px; height: 260px; display: block; margin: 18px auto 10px; }
  .qr-error { margin: 14px 0 0; padding: 10px 12px; border: 1px solid #b91c1c; border-radius: 10px; color: #991b1b; font-size: 13px; font-weight: 600; line-height: 1.4; }
  .scan { font-size: 22px; font-weight: 800; margin: 0; }
  .url { font-size: 11px; color: #666; margin: 8px 0 0; word-break: break-all; }
  @media print { body { padding: 0; } .card { border-width: 3px; } }
</style>
</head>
<body>
  <div class="card">
    ${restaurant ? `<p class="restaurant">${restaurant}</p>` : ""}
    <h1>${name}</h1>
    ${area ? `<p class="area">${area}</p>` : ""}
    <img id="qr" src="${qrUrl}" alt="QR code for ${name}" />
    <p id="qr-error" class="qr-error" hidden>QR code could not be loaded. Close this window, check that the table is active, and print again.</p>
    <p class="scan">Scan to order</p>
    <p class="url">${guestUrl}</p>
  </div>
  <script>
    (function () {
      var img = document.getElementById("qr");
      var err = document.getElementById("qr-error");
      var printed = false;
      function printNow() {
        if (printed) return;
        printed = true;
        setTimeout(function () { window.focus(); window.print(); }, 80);
      }
      function showError() {
        img.style.display = "none";
        if (err) err.hidden = false;
        printNow();
      }
      img.addEventListener("load", function () {
        if (img.naturalWidth > 0) printNow(); else showError();
      });
      img.addEventListener("error", showError);
      if (img.complete) {
        if (img.naturalWidth > 0) printNow(); else showError();
      }
      // Image kabhi settle na ho (stuck request) to bhi 4s baad print kholo — popup hang na ho.
      setTimeout(function () {
        if (printed) return;
        if (img.complete && img.naturalWidth > 0) printNow(); else showError();
      }, 4000);
    })();
  </script>
</body>
</html>`);
  win.document.close();
  win.focus();
  return true;
}
