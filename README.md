# Ridgeway Mileage

Odometer log for Ridgeway Aluminum's company trucks. Each driver types the odometer at the start and end of the work day; the readings go into their own sheet in the shared drive's **Mileage Logs** folder, where the sheet's formulas work out business and personal km.

- App: https://mlieuwen-code.github.io/ridgeway-mileage/
- `index.html` is the whole app (one file, no build step).
- `apps-script/Code.gs` is a copy of the backend. The real one lives in the Apps Script project **Ridgeway Mileage** (matt@ridgewayaluminum.com). After changing it there: Deploy > Manage deployments > pencil > Version: New version > Deploy, which keeps the same link.
- The crew code is the script property `CREW_CODE`. It is never kept in this repo.
