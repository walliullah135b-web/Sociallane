const q = new URLSearchParams(location.search);
document.getElementById("msg").textContent = q.get("msg") || "Starting…";
if (q.get("error")) {
  document.getElementById("spin").hidden = true;
  document.getElementById("msg").className = "err";
  document.getElementById("actions").hidden = false;
  document.getElementById("retry").onclick = () => window.sociallane.retry().catch((e) => (document.getElementById("msg").textContent = e.message));
  document.getElementById("logs").onclick = () => window.sociallane.openLogs();
}
