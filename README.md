# BuilderPOP · NEXUS Artisan Cafe (Voice + ISL Menu Ordering)

Clean, from-scratch NEXUS-style Cafe Ordering application featuring:
1. **Conversational Voice Cafe Booking**: Powered by **Self-Hosted LiveKit SDK Server** (`ws://127.0.0.1:7880` — zero LiveKit Cloud needed) + **Gemini Live (`gemini-3.8-live`)**, matching the 12 items on **OUR MENU** and issuing a unique **Order ID** (`NEXUS-ORD-001-XXXX`) + **Pickup Sequence Number (`TOKEN #001`, `#002`...)**.
2. **Accessible / Disabled Guest Flow (`Show → Count → 👍 → Payment → Order`)**: Full-screen camera HUD (`IslMenuCanvas`) where a guest shows & points on the **OUR MENU** card, shows **1–10 fingers** for quantity, confirms with **👍 Thumbs Up**, scans the **Mobile QR / Instant Pay**, and receives their **NEXUS Commercial Order Card + Thermal POS Token Slip**.
3. **GCP Connected (`builderpop-cafe` / `869952038949`)**: Linked to Billing Account `01135B-AE1856-9AA300`.

---
* **Process Flow**:
<img width="2400" height="900" alt="image" src="https://github.com/user-attachments/assets/51afe740-0760-4ae2-82e3-95b6eee6173c" />


* **Component Diagram**:
<img width="2400" height="900" alt="image" src="https://github.com/user-attachments/assets/898707c5-74c6-4965-bfeb-5491e079ce80" />

* **Conceptual UIX Diagram**:
<img width="2400" height="900" alt="image" src="https://github.com/user-attachments/assets/2f625d43-0b9f-4bfe-8db3-cfb39b18a68e" />

* **Actual UIX Diagram**:
<img width="2400" height="900" alt="image" src="https://github.com/user-attachments/assets/c75c19cf-24bf-4ad5-a27a-b4c2715ee7a0" />

## Sequential Orchestration Commands (`start-cafe.sh`)

### 1. Local Mode (Runs alongside NEXUS with zero port clash)
* **Launch all 4 subsystems sequentially (`LiveKit :7880` → `FastAPI :8000` → `Barista Worker` → `Next.js :3000`)**:
  ```bash
  cd /Users/aaravaadi/Downloads/builder-pop
  ./start-cafe.sh local
  ```
* **Check subsystem status**:
  ```bash
  ./start-cafe.sh status
  ```
* **Stop all local subsystems**:
  ```bash
  ./start-cafe.sh stop
  ```

### 2. Google Cloud Mode (`builderpop-cafe` / `869952038949`)
* **Deploy & launch sequentially (`Firewall & APIs` → `GCE Self-Hosted LiveKit VM` → `Cloud Run API` → `Cloud Run Web`)**:
  ```bash
  cd /Users/aaravaadi/Downloads/builder-pop
  ./start-cafe.sh gcp
  ```
* **Pause/stop GCE VM to save credits**:
  ```bash
  ./start-cafe.sh stop-gcp
  ```
