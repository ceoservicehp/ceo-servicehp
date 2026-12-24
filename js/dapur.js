"use strict";

function shouldIncludePpn(row, subtotalBeforePpn){
    const explicitValue = row?.include_ppn;
    if(explicitValue === true || explicitValue === "true" || explicitValue === 1 || explicitValue === "1"){
        return true;
    }

    const dibayar = Number(row?.amount_paid || 0);
    const ppn = Math.round(subtotalBeforePpn * 0.11);
    return dibayar > 0 && dibayar === subtotalBeforePpn + ppn;
}

const client = window.supabaseClient;
console.log("DAPUR JS VERSI BARU");

/* ================= CEK SESSION + ROLE ================= */
document.addEventListener("DOMContentLoaded", async () => {

    if(!client) return;

    const { data: { session } } = await client.auth.getSession();

    if(!session){
        window.location.href = "login.html";
        return;
    }

    const userId = session.user.id;

    const { data: roleData, error } = await client
        .from("admin_users")
        .select("role, is_active")
        .eq("user_id", userId)
        .maybeSingle();

    if(error){
        console.error(error);
        return;
    }

    if(!roleData || !roleData.is_active){
        alert("Akun belum diaktifkan admin.");
        await client.auth.signOut();
        window.location.href = "login.html";
        return;
    }

    localStorage.setItem("userRole", roleData.role);

    applyRolePermission(roleData.role);

    try{
        await loadCollaborationSettings();
    }catch(settingsError){
        console.error("Gagal memuat pengaturan kolaborasi:", settingsError);
        alert("Pengaturan kolaborasi tidak dapat dimuat. Pastikan migrasi database sudah diterapkan. " + (settingsError.message || ""));
        return;
    }

    loadOrders();
    loadStoreStatus();
    loadSpareparts();
    initUI();
});

/* ================= Permission ================= */
function applyRolePermission(role){
    currentAdminRole = role;
    const receiptLink = document.getElementById("receiptNavLink");
    if(receiptLink) receiptLink.style.display = role === "admin" || role === "superadmin" ? "flex" : "none";

    // STAFF tidak boleh hapus
    if(role === "staff"){
        const bulkDelete = document.getElementById("hapusTerpilih");
        if(bulkDelete) bulkDelete.style.display = "none";

        const deleteBtn = document.getElementById("deleteEdit");
        if(deleteBtn) deleteBtn.style.display = "none";
    }

    // ADMIN boleh edit, tapi tidak boleh hapus massal
    if(role === "admin"){
        const bulkDelete = document.getElementById("hapusTerpilih");
        if(bulkDelete) bulkDelete.style.display = "none";
    }

    // SUPERADMIN full access (tidak perlu disembunyikan)
}

/* ================= GLOBAL ================= */
let allOrders=[];
let currentSearch="";
let currentFilter="all";
let currentDateFilter = "";
let currentStatFilter = "all";
let selectedParts = [];
let ujangCapitalBalance = 0;
let collaborationSettingsHistory = [];
let activeServiceOrder = null;
let detailModalInvoker = null;
let currentAdminRole = "staff";

function closeDetailModal(){
    const modal = document.getElementById("detailModal");
    const appShell = document.querySelector(".app-shell");
    const orderId = activeServiceOrder?.id;
    const returnTarget = detailModalInvoker?.isConnected
        ? detailModalInvoker
        : [...document.querySelectorAll(".detail-btn")]
            .find(button => Number(button.dataset.id) === Number(orderId));

    if(appShell) appShell.inert = false;
    if(returnTarget) returnTarget.focus();
    else document.getElementById("btnOpen")?.focus();

    modal.setAttribute("aria-hidden", "true");
    modal.removeAttribute("aria-modal");
    modal.style.display = "none";
    detailModalInvoker = null;
}

async function loadCollaborationSettings(){
    const { data, error } = await client
        .from("service_collaboration_settings")
        .select("*")
        .order("effective_at", { ascending: true })
        .order("id", { ascending: true });

    if(error) throw error;
    if(!data?.length) throw new Error("Belum ada pengaturan kolaborasi.");

    collaborationSettingsHistory = data;
    updateCollaborationLabels();
    if(activeServiceOrder) updateCollaborationPreview();
}

function updateCollaborationLabels(){
    const currentSettings = collaborationSettingsHistory[collaborationSettingsHistory.length - 1];
    if(!currentSettings) return;
    const useLatestSettings = document.getElementById("edit-use-latest-collaboration-settings")?.checked || false;
    const settings = activeServiceOrder
        ? useLatestSettings
            ? window.serviceCollaboration.getLatestSettings(collaborationSettingsHistory)
            : window.serviceCollaboration.getSettingsForOrder(activeServiceOrder, collaborationSettingsHistory)
        : currentSettings;
    const partnerName = String(useLatestSettings
        ? settings.partner_name
        : activeServiceOrder?.collaboration_override?.partner_name_snapshot
            || activeServiceOrder?.partner_name_snapshot
            || settings.partner_name);
    const technicianOption = document.getElementById("technicianUjangOption");
    const sourceOption = document.getElementById("customerUjangOption");
    const previewLabel = document.getElementById("partnerShareLabel");
    const splitNote = document.getElementById("splitNoteText");
    const orderCreatedAt = Date.parse(activeServiceOrder?.created_at || "");
    const latestEffectiveAt = Date.parse(currentSettings.effective_at || "");
    const usesHistoricalSettings = Number.isFinite(orderCreatedAt)
        && Number.isFinite(latestEffectiveAt)
        && orderCreatedAt < latestEffectiveAt;
    const savedOverride = activeServiceOrder?.collaboration_override;
    const savedOverrideMatchesAssignment = savedOverride
        && document.getElementById("edit-teknisi")?.value === savedOverride.teknisi
        && document.getElementById("edit-sumber-pelanggan")?.value === savedOverride.sumber_pelanggan;

    if(technicianOption) technicianOption.textContent = partnerName;
    if(sourceOption) sourceOption.textContent = `Pelanggan ${partnerName}`;
    if(previewLabel) previewLabel.textContent = `Bagian ${partnerName}`;
    if(splitNote){
        const explanation = useLatestSettings
            ? "Skema terbaru akan diterapkan pada transaksi ini saat disimpan. "
            : savedOverrideMatchesAssignment
                ? "Transaksi ini memakai snapshot bagi hasil khusus yang sudah disimpan. "
                : usesHistoricalSettings
                ? "Transaksi ini memakai snapshot pengaturan saat dibuat; pengaturan terbaru hanya berlaku untuk transaksi baru. "
                : "Skema mengikuti pengaturan yang berlaku untuk transaksi ini. ";
        splitNote.textContent = `${explanation}Jika teknisi ${partnerName}, pelanggan ${partnerName} = ${settings.partner_source_partner_percent}% ${partnerName} / ${100 - Number(settings.partner_source_partner_percent)}% CEO dan pelanggan CEO = ${settings.partner_source_ceo_percent}% ${partnerName} / ${100 - Number(settings.partner_source_ceo_percent)}% CEO. Jika teknisi CEO, pelanggan ${partnerName} = ${settings.partner_source_ceo_percent}% ${partnerName} / ${100 - Number(settings.partner_source_ceo_percent)}% CEO dan pelanggan CEO = 100% CEO.`;
    }
}

function refreshCollaborationSettingsIfVisible(){
    if(document.visibilityState !== "visible") return;
    loadCollaborationSettings().catch(error => {
        console.error("Gagal memperbarui pengaturan kolaborasi:", error);
    });
}

function initCollaborationSettingsSync(){
    window.addEventListener("storage", event => {
        if(event.key === "service-collaboration-settings-updated"){
            refreshCollaborationSettingsIfVisible();
        }
    });
    document.addEventListener("visibilitychange", refreshCollaborationSettingsIfVisible);
}

async function loadUjangCapitalBalance(){
    const el = document.getElementById("ujang-capital-balance");
    if(!client) return 0;
    try{
        const { data, error } = await client.rpc("get_ujang_capital_balance");
        if(error) throw error;
        ujangCapitalBalance = Number(data || 0);
        if(el) el.textContent = rupiah(ujangCapitalBalance);
        return ujangCapitalBalance;
    }catch(err){
        console.error("Gagal membaca saldo modal UJANG:", err);
        if(el) el.textContent = "Tidak tersedia";
        return 0;
    }
}

async function syncOrderCapital(orderId, owner, amount){
    const { data, error } = await client.rpc("sync_ujang_order_capital", {
        p_order_id: orderId,
        p_capital_owner: owner,
        p_capital_amount: amount
    });
    if(error) throw error;
    if(data && data.balance !== undefined){
        ujangCapitalBalance = Number(data.balance || 0);
    }
    return data;
}

async function settleUjangOrder(orderId){
    const { data, error } = await client.rpc("settle_ujang_service_order", { p_order_id: orderId });
    if(error) throw error;
    return data;
}

/* ================= PAGINATION ================= */
let currentPage = 1;
let pageSize = 10;
let totalRows = 0;

/* ================= SPAREPART MANUAL ================= */
function initSparepartManual(){

  const container = document.getElementById("sparepartContainer");
  const addBtn = document.getElementById("addSparepartBtn");

  if(!container || !addBtn) return;

  addBtn.onclick = () => {

    const row = document.createElement("div");
    row.className = "sparepart-row";

    row.innerHTML = `
      <input type="text" class="sparepart-name" placeholder="Nama Sparepart">

      <input type="text" class="sparepart-price rupiah-input" placeholder="Harga">

      <button type="button" class="btn-remove-sparepart">
        ✕
      </button>
    `;

    container.appendChild(row);

    initRupiahInputs();
    hitungTotalManualSparepart();
  };

  container.addEventListener("click", e=>{
    if(e.target.classList.contains("btn-remove-sparepart")){
      e.target.parentElement.remove();
      hitungTotalManualSparepart();
    }
  });

  container.addEventListener("input", e=>{
    if(e.target.classList.contains("sparepart-price")){
      hitungTotalManualSparepart();
    }
  });

}

function hitungTotalManualSparepart(){

  let total = 0;

  document.querySelectorAll(".sparepart-price").forEach(input=>{
    total += parseRupiah(input.value);
  });

  const totalField = document.getElementById("edit-total-sparepart");

  if(totalField){
    totalField.value = formatRupiahInput(total.toString());
  }

  if(typeof updateCollaborationPreview === "function"){
    updateCollaborationPreview();
    hitungPembayaran();
  }

}

function kumpulkanSparepartManual(){

  const rows = document.querySelectorAll(".sparepart-row");

  let data = [];

  rows.forEach(row=>{

    const nama = row.querySelector(".sparepart-name")?.value || "";
    const harga = parseRupiah(row.querySelector(".sparepart-price")?.value || "0");

    if(nama){
      data.push({
        nama:nama,
        harga:harga,
        qty:1
      });
    }

  });

  document.getElementById("edit-sparepart").value = JSON.stringify(data);

}

/* ================= STATUS TOKO ================= */
async function loadStoreStatus(){

    if(!client) return;

    const {data}=await client
        .from("store_status")
        .select("is_open")
        .eq("id",1)
        .maybeSingle();

    updateAdminStatus(data?.is_open ?? false);
}

function updateAdminStatus(open){
    const msg=document.getElementById("admin-status");
    if(!msg) return;

    if(open){
        msg.innerHTML="🟢 Layanan Dibuka";
        msg.className="store-status open";
    }else{
        msg.innerHTML="🔴 Layanan Ditutup";
        msg.className="store-status closed";
    }
}

async function setStore(open){

    if(!client) return;

    await client
        .from("store_status")
        .update({is_open:open})
        .eq("id",1);

    updateAdminStatus(open);
}

/* ================= FORMAT RUPIAH ================= */
function formatRupiahInput(value){
  return value
    .replace(/[^\d]/g,"")
    .replace(/\B(?=(\d{3})+(?!\d))/g,".");
}

function parseRupiah(value){
  return parseInt(value.replace(/\./g,"")) || 0;
}

function rupiah(angka){
    if(!angka) return "Rp 0";

    return "Rp " + Number(angka).toLocaleString("id-ID");
}

function initRupiahInputs(){

  document.querySelectorAll(".rupiah-input").forEach(input=>{

    if(input.dataset.init) return; // cegah double event
    input.dataset.init = true;

    input.addEventListener("input", function(){

      let cursor = this.selectionStart;
      let before = this.value.length;

      const raw = this.value.replace(/[^\d]/g,"");
      this.value = formatRupiahInput(raw);

      let after = this.value.length;
      this.selectionEnd = cursor + (after - before);

    });

  });

}

/* ================= DASHBOARD STATS ================= */
async function loadServiceStats(){
  if(!client) return;
  try{
    const { data, error } = await client
      .from("service_orders")
      .select("status");

    if(error) throw error;
    const rows = data || [];
    const setText = (id, value) => {
      const el = document.getElementById(id);
      if(el) el.textContent = value;
    };

    setText("statServiceTotal", rows.length);
    setText("statServicePending", rows.filter(r => (r.status || "pending") === "pending").length);
    setText("statServiceProcess", rows.filter(r => r.status === "proses").length);
    setText("statServiceDone", rows.filter(r => r.status === "selesai").length);
    setText("statServiceCancelled", rows.filter(r => r.status === "batal").length);
  }catch(err){
    console.error("Gagal memuat statistik service:", err);
  }
}

/* ================= LOAD DATA ================= */
async function loadOrders(){

    const tbody=document.getElementById("orderTable");
    if(!tbody || !client) return;

    tbody.innerHTML=`<tr><td colspan="10" class="empty-row"><i class="fa-solid fa-spinner fa-spin"></i> Memuat service...</td></tr>`;

    /* hitung pagination */

    const start = (currentPage - 1) * pageSize;
    const end = start + pageSize - 1;

    let query = client
    .from("service_orders")
    .select("*",{count:"exact"})
    .order("created_at",{ascending:false});

    if(currentSearch){
    query = query.ilike("nama", `%${currentSearch}%`);
    }

    if(currentFilter !== "all"){
    query = query.ilike("metode", `%${currentFilter.replace(/-/g," ")}%`);
    }

    if(currentDateFilter){
    query = query
        .gte("created_at", currentDateFilter + "T00:00:00")
        .lte("created_at", currentDateFilter + "T23:59:59");
    }

    // Filter cepat dari card statistik
    if(currentStatFilter !== "all"){
        query = query.eq("status", currentStatFilter);
    }
    
    const {data,error,count} = await query.range(start,end);

    if(error){
        tbody.innerHTML=`<tr><td colspan="10" class="empty-row">Gagal memuat data service</td></tr>`;
        console.error(error);
        return;
    }

    totalRows = count;

    try{
        allOrders = await window.serviceCollaboration.attachOrderOverrides(client, data || []);
    }catch(overrideError){
        tbody.innerHTML=`<tr><td colspan="10" class="empty-row">Gagal memuat snapshot bagi hasil service</td></tr>`;
        console.error("Gagal memuat override bagi hasil service:", overrideError);
        return;
    }

    renderTable();
    updatePagination();
    loadServiceStats();
}

/* ================= UPDATE PAGINATION ================= */

function updatePagination(){

    const totalPages = Math.ceil(totalRows / pageSize);
    const pageNumbers = document.getElementById("pageNumbers");

    if(!pageNumbers) return;

    pageNumbers.innerHTML = "";

    const maxVisible = 5;

    let startPage = Math.max(1, currentPage - 2);
    let endPage = Math.min(totalPages, startPage + maxVisible - 1);

    if(endPage - startPage < maxVisible - 1){
        startPage = Math.max(1, endPage - maxVisible + 1);
    }

    /* halaman pertama */

    if(startPage > 1){

        const firstBtn = document.createElement("button");
        firstBtn.textContent = 1;

        firstBtn.onclick = ()=>{
            currentPage = 1;
            loadOrders();
        };

        pageNumbers.appendChild(firstBtn);

        if(startPage > 2){
            const dots = document.createElement("span");
            dots.textContent = "...";
            pageNumbers.appendChild(dots);
        }
    }

    /* halaman tengah */

    for(let i=startPage;i<=endPage;i++){

        const btn = document.createElement("button");
        btn.textContent = i;

        if(i === currentPage){
            btn.classList.add("active");
        }

        btn.onclick = ()=>{
        currentPage = i;
        loadOrders();
    };

        pageNumbers.appendChild(btn);
    }

    /* halaman terakhir */

    if(endPage < totalPages){

        if(endPage < totalPages - 1){

            const dots = document.createElement("span");
            dots.textContent = "...";
            pageNumbers.appendChild(dots);
        }

        const lastBtn = document.createElement("button");
        lastBtn.textContent = totalPages;

        lastBtn.onclick = ()=>{
            currentPage = totalPages;
            loadOrders();
        };

        pageNumbers.appendChild(lastBtn);
    }

    /* prev next */

    const prevBtn = document.getElementById("prevPage");
    const nextBtn = document.getElementById("nextPage");

    if(prevBtn) prevBtn.disabled = currentPage === 1;
    if(nextBtn) nextBtn.disabled = currentPage === totalPages;

    /* page info */

    const info = document.getElementById("pageInfo");
    
    if(info){
    
    const start = (currentPage - 1) * pageSize + 1;
    const end = Math.min(currentPage * pageSize, totalRows);
    
    info.innerText = totalRows ? `${start}-${end} dari ${totalRows} service` : "0 service";
    }
}

/* ================= PREV PAGE ================= */

document.getElementById("prevPage")
?.addEventListener("click",()=>{

    if(currentPage > 1){
        currentPage--;
        loadOrders();
    }

});

/* ================= NEXT PAGE ================= */

document.getElementById("nextPage")
?.addEventListener("click",()=>{

    const totalPages = Math.ceil(totalRows / pageSize);

    if(currentPage < totalPages){
        currentPage++;
        loadOrders();
    }

});


/* ================= PAGE SIZE ================= */

document.getElementById("pageSize")
?.addEventListener("change",function(){

pageSize = Number(this.value);
currentPage = 1;

loadOrders();

});

/* ================= LOAD SPAREPART ================= */
async function loadSpareparts(){

  if(!client) return;

  const { data, error } = await client
    .from("products")
    .select("*")
    .order("name", { ascending:true });

  if(error){
    console.error(error);
    return;
  }

  const select = document.getElementById("sparepartSelect");
  if(!select) return;

  select.innerHTML = `<option value="">Pilih Sparepart</option>`;

  data.forEach(item=>{
  select.innerHTML += `
    <option value="${item.id}"
      data-nama="${item.nama || item.name}"
      data-harga="${item.harga || item.price}"
      data-stok="${item.stok || item.stock}"
      ${(item.stok || item.stock) <= 0 ? "disabled" : ""}>
      ${(item.nama || item.name)} (Stok: ${(item.stok || item.stock)})
    </option>
  `;
});
}

/* ================= RENDER TABLE ================= */
function renderTable(){
    const tbody=document.getElementById("orderTable");
    if(!tbody) return;

    let rows = allOrders;
    
    if(rows.length===0){
        tbody.innerHTML=`<tr><td colspan="10" class="empty-row">Tidak ada service yang sesuai.</td></tr>`;
        return;
    }

    tbody.innerHTML="";

    rows.forEach((row,i)=>{

    const nomor = (currentPage - 1) * pageSize + i + 1;
    const technicianName = String(row.teknisi || "CEO").trim().toUpperCase() === "UJANG"
        ? window.serviceCollaboration.getPercentages(row, collaborationSettingsHistory).partnerName
        : row.teknisi || "CEO";
    const escapedTechnicianName = window.serviceCollaboration.escapeHtml(technicianName);

        let statusClass="status-pending";
        if(row.status==="proses") statusClass="status-proses";
        if(row.status==="selesai") statusClass="status-selesai";
        if(row.status==="batal") statusClass="status-batal";

        const totalSebelumPpn =
            Number(row.total_sparepart || 0) +
            Number(row.transport || 0) +
            Number(row.jasa || 0);
        const totalKeseluruhan = totalSebelumPpn
            + (shouldIncludePpn(row, totalSebelumPpn) ? Math.round(totalSebelumPpn * 0.11) : 0);


        const tanggal = row.created_at
            ? new Date(row.created_at).toLocaleDateString("id-ID",{
                day:"2-digit",
                month:"short",
                year:"numeric"
            })
            : "-";

        tbody.innerHTML+=`
        <tr>
            <td><input type="checkbox" class="row-check" data-id="${row.id}"></td>
            <td><span class="row-number">${nomor}</span></td>
            <td><div class="customer-cell"><strong>${row.nama ?? "-"}</strong><small>${row.kategori_perangkat || "Perangkat"}${row.tipe_model ? ` · ${row.tipe_model}` : ""}</small></div></td>
            <td><span class="technician-badge ${String(row.teknisi || "CEO").toLowerCase()}"><i class="fa-solid fa-user-gear"></i> ${escapedTechnicianName}</span></td>
            <td><div class="address-cell">${row.alamat ?? "-"}</div></td>
            <td>
                ${
                   row.phone
                    ? `<a href="https://wa.me/${formatWa(row.phone)}?text=${encodeURIComponent(
`Halo ${row.nama},
Terima kasih telah menggunakan layanan
CEO Part & Service HP 📱

Untuk melihat status perbaikan perangkat Anda, silakan cek melalui halaman berikut:

🔎 Cek Status Service:
https://ceo-servicehp.vercel.app/ceo_status.html

Silakan masukkan Nama Anda yang sesuai pada saat pengisian form untuk melihat status service terbaru.
Jika ada pertanyaan silakan balas pesan ini.
                        
Terima kasih 🙏
CEO Part & Service HP`
                    )}"
                    target="_blank"
                    class="wa-link">
                    <i class="fab fa-whatsapp"></i> ${row.phone}
                    </a>`
                    : "-"
                }
            </td>
            <td>${tanggal}</td>
            <td>
                <span class="status-badge ${statusClass}">
                    <i class="fa-solid fa-circle"></i> ${row.status ?? "pending"}
                </span>
            </td>
            <td><div class="total-cell"><strong>${rupiah(totalKeseluruhan)}</strong><small>${row.payment_status || "Belum Lunas"}</small></div></td>
            <td>
              <button class="detail-btn" data-id="${row.id}">
                <i class="fa-solid fa-eye"></i> Detail
              </button>
              ${
                (currentAdminRole === "admin" || currentAdminRole === "superadmin") && row.status === "selesai"
                  ? `<a href="kwitansi.html?order_id=${encodeURIComponent(row.id)}" class="receipt-btn"><i class="fa-solid fa-receipt"></i> Kwitansi</a>`
                  : ""
              }
            
              <a href="../nota.html?id=${row.id}" target="_blank" class="nota-btn">
                <i class="fa-solid fa-file-invoice"></i> Nota
              </a>
            
                <button class="wa-invoice-btn"
                  data-phone="${row.phone}"
                  data-id="${row.id}"
                  data-nama="${row.nama}"
                  data-status="${row.status}">
                  <i class="fa-brands fa-whatsapp"></i> Kirim
                </button>
            
            </td>
        </tr>
        `;
    });
}

/* ================= KIRIM NOTA KE WA ================= */
document.addEventListener("click", e => {

  const btn = e.target.closest(".wa-invoice-btn");
  if(!btn) return;

    const phone = btn.dataset.phone;
    const id = btn.dataset.id;
    const nama = btn.dataset.nama;
    const status = btn.dataset.status;

  if(!phone){
    alert("Nomor HP tidak tersedia");
    return;
  }
    
    const url = window.location.origin + "/nota.html?id=" + id;
    const garansi = allOrders.find(o => o.id == id)?.garansi;
   const garansiText = garansi
  ? `📅 Masa Garansi: ${new Date(garansi).toLocaleDateString("id-ID")} (${getStatusGaransi(garansi)})`
  : "📅 Masa Garansi: Menyesuaikan jenis perbaikan";

  let msg =
`Berikut adalah invoice service HP Anda di
CEO Part & Service.

📄 *INVOICE SERVICE HP*
Nama: ${nama}
Status Service: ${status}
Status Pembayaran: Silakan cek invoice
Transfer ke No Rekening BCA
a.n *Ikmal Falahi* *No. Rek* *5855369360*

${garansiText}
*Syarat & Ketentuan Garansi:*
    
Kami berkomitmen memberikan kualitas terbaik pada setiap layanan perbaikan. 
Garansi diberikan sesuai dengan jenis kerusakan dan tindakan service yang dilakukan.
-Garansi hanya berlaku untuk kerusakan yang sama dengan perbaikan sebelumnya
-Segel atau label garansi wajib dalam kondisi utuh
-Tidak berlaku jika perangkat terkena air atau cairan
-Kerusakan fisik (jatuh, retak, tekanan, dll) tidak termasuk garansi
-Tidak berlaku jika unit telah dibongkar atau diperbaiki pihak lain

Detail masa garansi akan diinformasikan langsung oleh teknisi setelah pengecekan perangkat :
      ✔ Transparansi kondisi & biaya sebelum pengerjaan
      ✔ Pengecekan menyeluruh sebelum unit diserahkan

Lihat Invoice:
${url}`;

  const phoneFix = phone.replace(/^0/,"62");

  window.open(`https://wa.me/${phoneFix}?text=${encodeURIComponent(msg)}`);

});
/* ================= Format WA ================= */
function formatWa(number){
    if(!number) return "";
    number = number.toString().replace(/\D/g,""); // hapus selain angka

    if(number.startsWith("0")){
        number = "62" + number.substring(1);
    }

    return number;
}

/* ================= STATUS GARANSI ================= */
function getStatusGaransi(date){
  if(!date) return "Tidak Ada";

  const today = new Date();
  const garansi = new Date(date);

  // reset jam biar compare tanggal saja
  today.setHours(0,0,0,0);
  garansi.setHours(0,0,0,0);

  return garansi >= today ? "🟢 Aktif" : "🔴 Habis";
}

/* ================= Render Sparepart ================= */
function renderSelectedParts(){
    const container = document.getElementById("selectedSpareparts");
    if(!container) return;
    
    container.innerHTML = "";

  selectedParts.forEach((item,index)=>{
    container.innerHTML += `
      <div class="selected-item">
        <div class="sp-col sp-name">${item.nama}</div>
        <div class="sp-col sp-price">
          Rp ${Number(item.harga).toLocaleString("id-ID")}
        </div>
        <div class="sp-col">
          <input type="number"
            min="1"
            value="${item.qty}"
            class="sp-qty"
            onchange="updateQty(${index}, this.value)">
        </div>
        <div class="sp-col">
         <button class="sp-remove"
          onclick="removePart(${index})">✕</button>
        </div>
      </div>
    `;
  });

  document.getElementById("edit-sparepart").value =
    JSON.stringify(selectedParts);
}

/* ================= KOLABORASI TEKNISI ================= */
function getCollaborationValues(){
    const teknisi = document.getElementById("edit-teknisi")?.value || "CEO";
    const sumber = document.getElementById("edit-sumber-pelanggan")?.value || "CEO";
    const spare = parseRupiah(document.getElementById("edit-total-sparepart")?.value || "0");
    const transport = parseRupiah(document.getElementById("edit-transport")?.value || "0");
    const jasa = parseRupiah(document.getElementById("edit-jasa")?.value || "0");
    const modalSparepart = parseRupiah(document.getElementById("edit-modal-sparepart")?.value || "0");
    const sumberModal = document.getElementById("edit-sumber-modal-sparepart")?.value || "CEO";
    const total = spare + transport + jasa;
    const dasarBagiHasil = Math.max((total - transport) - modalSparepart, 0);
    const percentages = window.serviceCollaboration.getPercentages(
        activeServiceOrder,
        collaborationSettingsHistory,
        {
            teknisi,
            sumber,
            useLatestSettings: document.getElementById("edit-use-latest-collaboration-settings")?.checked || false
        }
    );
    const persenUjang = percentages.persenUjang;
    const persenCeo = percentages.persenCeo;

    const bagianUjang = Math.round(dasarBagiHasil * persenUjang / 100);
    const bagianCeo = dasarBagiHasil - bagianUjang;

    return { teknisi, sumber, spare, transport, jasa, total, modalSparepart, sumberModal, dasarBagiHasil, persenUjang, persenCeo, bagianUjang, bagianCeo, partnerName: percentages.partnerName };
}

function updateCollaborationPreview(){
    const v = getCollaborationValues();
    const totalEl = document.getElementById("edit-total");
    if(totalEl) totalEl.value = formatRupiahInput(String(v.total));
    const ppn = document.getElementById("edit-include-ppn")?.checked
        ? Math.round(v.total * 0.11)
        : 0;
    const ppnEl = document.getElementById("edit-ppn");
    const grandTotalEl = document.getElementById("edit-grand-total");
    if(ppnEl) ppnEl.value = formatRupiahInput(String(ppn));
    if(grandTotalEl) grandTotalEl.value = formatRupiahInput(String(v.total + ppn));

    const sumberEl = document.getElementById("edit-sumber-pelanggan");
    const helpEl = document.getElementById("sumberHelp");
    if(sumberEl){
        sumberEl.disabled = false;
    }
    updateCollaborationLabels();
    if(helpEl){
        helpEl.textContent = v.sumber === "UJANG"
            ? `${v.partnerName} sebagai sumber pelanggan: ${v.persenUjang}% ${v.partnerName} / ${v.persenCeo}% CEO${v.teknisi === "CEO" ? " (CEO mendapat bagian lebih besar)." : "."}`
            : v.teknisi === "UJANG"
                ? `CEO sebagai sumber pelanggan: ${v.persenUjang}% ${v.partnerName} / ${v.persenCeo}% CEO.`
                : "CEO sebagai sumber pelanggan dan teknisi: tidak ada pembagian dengan mitra.";
    }

    const rule = document.getElementById("splitRuleText");
    if(rule){
        rule.textContent = v.persenUjang > 0
            ? `Teknisi ${v.teknisi} • ${v.partnerName} ${v.persenUjang}% • CEO ${v.persenCeo}%`
            : `Teknisi ${v.teknisi} • CEO 100%`;
    }

    const dasar = document.getElementById("preview-bagi-hasil");
    const ujang = document.getElementById("preview-ujang");
    const ceo = document.getElementById("preview-ceo");
    const ujangPct = document.getElementById("preview-ujang-pct");
    const ceoPct = document.getElementById("preview-ceo-pct");
    if(dasar) dasar.textContent = rupiah(v.dasarBagiHasil);
    if(ujang) ujang.textContent = rupiah(v.bagianUjang);
    if(ceo) ceo.textContent = rupiah(v.bagianCeo);
    if(ujangPct) ujangPct.textContent = `${v.persenUjang}% dari laba service`;
    if(ceoPct) ceoPct.textContent = `${v.persenCeo}% dari laba service`;

    const capitalHelp = document.getElementById("ujang-capital-help");
    if(capitalHelp){
        capitalHelp.textContent = v.sumberModal === "UJANG"
            ? `Modal ${rupiah(v.modalSparepart)} akan memakai saldo UJANG. Saldo tersedia saat ini ${rupiah(ujangCapitalBalance)}.`
            : "Pembelian sparepart memakai modal CEO; saldo modal UJANG tidak berubah.";
    }
}

/* ================= INIT ================= */
function initUI(){

    initCollaborationSettingsSync();

    document.getElementById("btnOpen").onclick=()=>setStore(true);
    document.getElementById("btnClose").onclick=()=>setStore(false);

    document.getElementById("tanggalOtomatis").textContent=
        new Date().toLocaleString("id-ID");

    document.getElementById("edit-amount-paid")
        ?.addEventListener("input", hitungPembayaran);
    
    document.getElementById("edit-use-top")
        ?.addEventListener("change", hitungPembayaran);
    
    document.getElementById("edit-top-days")
        ?.addEventListener("input", hitungPembayaran);
    
    document.getElementById("edit-total")
        ?.addEventListener("input", hitungPembayaran);

    loadUjangCapitalBalance().then(updateCollaborationPreview);

    ["edit-teknisi","edit-sumber-pelanggan","edit-sumber-modal-sparepart"].forEach(id=>{
        document.getElementById(id)?.addEventListener("change", updateCollaborationPreview);
    });
    document.getElementById("edit-use-latest-collaboration-settings")
        ?.addEventListener("change", updateCollaborationPreview);
    document.getElementById("edit-include-ppn")?.addEventListener("change", ()=>{
        updateCollaborationPreview();
        hitungPembayaran();
    });

    ["edit-transport","edit-jasa","edit-modal-sparepart"].forEach(id=>{
        document.getElementById(id)?.addEventListener("input", ()=>{
            updateCollaborationPreview();
            hitungPembayaran();
        });
    });

    document.getElementById("sparepartContainer")?.addEventListener("input", ()=>{
        setTimeout(()=>{
            updateCollaborationPreview();
            hitungPembayaran();
        },0);
    });

    initRupiahInputs();
    initSparepartManual();

    /* ================= DETAIL MODAL ================= */

 document.addEventListener("click", e=>{
        const detailButton = e.target.closest(".detail-btn");
        if(!detailButton) return;

        const id=parseInt(detailButton.dataset.id);
        const data=allOrders.find(o=>o.id===id);
        if(!data) return;

        detailModalInvoker = detailButton;
        activeServiceOrder = data;
        document.getElementById("edit-use-latest-collaboration-settings").checked = false;
        document.getElementById("edit-id").value=data.id;
        document.getElementById("edit-nama").value=data.nama ?? "";
        document.getElementById("edit-phone").value=data.phone ?? "";
        document.getElementById("edit-alamat").value=data.alamat ?? "";
        document.getElementById("edit-kategori-perangkat").value=data.kategori_perangkat ?? "";
        document.getElementById("edit-tipe-model").value=data.tipe_model ?? "";
        document.getElementById("edit-problem").value=data.problem ?? "";
        document.getElementById("edit-metode").value=data.metode ?? "";
        document.getElementById("edit-teknisi").value = data.teknisi || "CEO";
        const savedOverrideMatchesTechnician = String(data.collaboration_override?.teknisi || "").trim().toUpperCase()
            === String(data.teknisi || "CEO").trim().toUpperCase();
        document.getElementById("edit-sumber-pelanggan").value = savedOverrideMatchesTechnician
            ? data.collaboration_override.sumber_pelanggan
            : data.sumber_pelanggan || "CEO";
        document.getElementById("edit-modal-sparepart").value =
        formatRupiahInput((data.modal_sparepart || 0).toString());
        document.getElementById("edit-sumber-modal-sparepart").value = data.sumber_modal_sparepart || "CEO";
        document.getElementById("edit-ekspedisi").value =
        data.ekspedisi ?? "";
    
        document.getElementById("edit-resi").value =
        data.resi ?? "";
        // reset dulu
            selectedParts = [];

            if(data.sparepart){
            
              if(typeof data.sparepart === "string"){
            
                if(data.sparepart !== "Tidak ada"){
                  try{
                    selectedParts = JSON.parse(data.sparepart);
                  }catch{
                    selectedParts = [];
                  }
                }
            
              }else if(Array.isArray(data.sparepart)){
                selectedParts = data.sparepart;
              }
            
            }
            
            const container = document.getElementById("sparepartContainer");
            if(container) container.innerHTML = "";
            
            selectedParts.forEach(item => {
            
              const row = document.createElement("div");
              row.className = "sparepart-row";
            
              row.innerHTML = `
                <input type="text" class="sparepart-name" value="${item.nama}">
                <input type="text" class="sparepart-price rupiah-input" value="${formatRupiahInput(item.harga.toString())}">
                <button type="button" class="btn-remove-sparepart">✕</button>
              `;
            
              container.appendChild(row);
            
            });
            
            initRupiahInputs();
            hitungTotalManualSparepart();
        
        document.getElementById("edit-total-sparepart").value =
        formatRupiahInput((data.total_sparepart ?? 0).toString());
        
        document.getElementById("edit-transport").value =
        formatRupiahInput((data.transport ?? 0).toString());
        
        document.getElementById("edit-jasa").value =
        formatRupiahInput((data.jasa ?? 0).toString());
        
        document.getElementById("edit-total").value =
        formatRupiahInput((data.total ?? 0).toString());;
        document.getElementById("edit-include-ppn").checked =
            shouldIncludePpn(data, Number(data.total || 0));
        /* ===== LOAD DATA TOP ===== */
        document.getElementById("edit-use-top").checked = data.use_top || false;
        document.getElementById("edit-top-days").value = data.top_days || 0;
        document.getElementById("edit-amount-paid").value =
        formatRupiahInput((data.amount_paid || 0).toString());
        document.getElementById("edit-remaining").value =
        formatRupiahInput((data.remaining_amount || 0).toString());
        document.getElementById("edit-payment-status").value = data.payment_status || "Belum Lunas";
        document.getElementById("edit-due-date").value = data.due_date || "-";
        document.getElementById("edit-status").value=data.status ?? "pending";
        document.getElementById("edit-garansi").value = 
            data.garansi ? data.garansi.split("T")[0] : "";
        document.getElementById("edit-tanggal-selesai").value =
        data.tanggal_selesai
            ? new Date(data.tanggal_selesai).toLocaleString("id-ID")
            : "-";
        document.getElementById("edit-tanggal").value =
        new Date(data.created_at).toLocaleString("id-ID",{
            weekday:"long",
            day:"2-digit",
            month:"long",
            year:"numeric",
            hour:"2-digit",
            minute:"2-digit"
        });
        document.getElementById("edit-coord").value=data.coord ?? "";
        updateCollaborationPreview();
        hitungPembayaran();

        // Preview Bukti Transfer (dari user)
        const buktiTransferDiv = document.getElementById("edit-bukti-transfer-preview");
        buktiTransferDiv.innerHTML = data.bukti
            ? `<a href="${data.bukti}" target="_blank" class="bukti-link">
                 <i class="fa-solid fa-image"></i> Lihat Bukti
               </a>`
            : "Tidak ada bukti transfer";

        // Preview Bukti Service Selesai (dari admin)
        const buktiSelesaiDiv = document.getElementById("edit-bukti-selesai-preview");
        buktiSelesaiDiv.innerHTML = data.bukti_service
            ? `<a href="${data.bukti_service}" target="_blank" class="bukti-link">
                 <i class="fa-solid fa-camera"></i> Lihat Bukti
               </a>`
            : "Belum ada bukti service selesai";

        const modal = document.getElementById("detailModal");
        const appShell = document.querySelector(".app-shell");
        if(appShell) appShell.inert = true;
        modal.removeAttribute("aria-hidden");
        modal.setAttribute("aria-modal", "true");
        modal.style.display = "flex";
        document.getElementById("closeModal").focus();
    });

    /* CLOSE MODAL */
    document.getElementById("closeModal").onclick=()=>{
        closeDetailModal();
    };

    document.getElementById("closeEdit")?.addEventListener("click", ()=>{
        closeDetailModal();
    });

    /* SAVE EDIT */
   document.getElementById("saveEdit").onclick = async () => {

    // ambil data dari form
    selectedParts = [];
    
    document.querySelectorAll(".sparepart-row").forEach(row=>{
    
      const nama = row.querySelector(".sparepart-name")?.value || "";
      const harga = parseRupiah(row.querySelector(".sparepart-price")?.value || "0");
    
      if(nama){
        selectedParts.push({
          nama:nama,
          harga:harga,
          qty:1
        });
      }
    
    });

   // simpan item yang sedang ada di list
   document.getElementById("edit-sparepart").value =
       JSON.stringify(selectedParts);

    const id = parseInt(document.getElementById("edit-id").value);
    const existingData = allOrders.find(o => o.id === id);
    const collaboration = getCollaborationValues();
    const collaborationSnapshot = {
        teknisi: collaboration.teknisi,
        sumber_pelanggan: collaboration.sumber,
        partner_name_snapshot: collaboration.partnerName,
        bagi_hasil_dasar: collaboration.dasarBagiHasil,
        persen_ujang: collaboration.persenUjang,
        persen_ceo: collaboration.persenCeo,
        bagian_ujang: collaboration.bagianUjang,
        bagian_ceo: collaboration.bagianCeo
    };

    let buktiUrl = null;

    const fileInput = document.getElementById("edit-bukti-file");
    const file = fileInput.files[0];
    
    /* ================= UPLOAD FOTO ================= */
    if(file){

        const fileName = `service-${id}-${Date.now()}.${file.name.split('.').pop()}`;

        const { error:uploadError } = await client.storage
            .from("bukti-service")
            .upload(fileName, file);

        if(uploadError){
            alert("Gagal upload foto bukti");
            console.error(uploadError);
            return;
        }

        const { data } = client.storage
            .from("bukti-service")
            .getPublicUrl(fileName);

        buktiUrl = data.publicUrl;
    }

/* ================= UPDATE DATABASE ================= */
// 🔥 TAMBAHKAN INI
const newStatus = document.getElementById("edit-status").value;
const { data: { user } } = await client.auth.getUser();

let tanggalSelesai = existingData?.tanggal_selesai || null;

/*
 * Jika status BARU saja diubah menjadi "selesai",
 * selalu gunakan waktu saat ini sebagai tanggal selesai.
 * Jadi tanggal selesai tidak lagi ikut tanggal masuk.
 *
 * Jika order memang sudah berstatus selesai sebelumnya
 * lalu admin hanya mengedit data lain, tanggal selesai lama dipertahankan.
 */
if(newStatus === "selesai" && existingData?.status !== "selesai"){
  tanggalSelesai = new Date().toISOString();
}

/*
 * Jika status dikembalikan dari selesai ke status lain,
 * kosongkan tanggal selesai agar nanti saat diselesaikan lagi
 * akan memakai waktu terbaru.
 */
if(newStatus !== "selesai"){
  tanggalSelesai = null;
}

const { data: savedOrder, error } = await client
  .from("service_orders")
  .update({
      nama: document.getElementById("edit-nama").value,
      phone: document.getElementById("edit-phone").value,
      alamat: document.getElementById("edit-alamat").value,
      kategori_perangkat: document.getElementById("edit-kategori-perangkat").value || null,
      tipe_model: document.getElementById("edit-tipe-model").value || null,
      problem: document.getElementById("edit-problem").value,
      metode: document.getElementById("edit-metode").value,
      ...collaborationSnapshot,
      modal_sparepart: parseRupiah(document.getElementById("edit-modal-sparepart").value || "0"),
      sumber_modal_sparepart: document.getElementById("edit-sumber-modal-sparepart").value || "CEO",
      ekspedisi: document.getElementById("edit-ekspedisi").value || null,
      resi: document.getElementById("edit-resi").value || null,
      sparepart: JSON.stringify(selectedParts),
      total_sparepart: collaboration.spare,
      transport: collaboration.transport,
      jasa: collaboration.jasa,
      total: collaboration.total,
      include_ppn: document.getElementById("edit-include-ppn").checked,
      status: newStatus,
      garansi: document.getElementById("edit-garansi").value || null,
      tanggal_selesai: tanggalSelesai,
      coord: document.getElementById("edit-coord").value,

      use_top: document.getElementById("edit-use-top").checked,
      top_days: parseInt(document.getElementById("edit-top-days").value) || 0,
        amount_paid: parseRupiah(document.getElementById("edit-amount-paid").value),
        remaining_amount: parseRupiah(document.getElementById("edit-remaining").value),
      payment_status: document.getElementById("edit-payment-status").value,
      due_date: document.getElementById("edit-due-date").value === "-" 
                ? null 
                : document.getElementById("edit-due-date").value,

      bukti_service: buktiUrl || existingData?.bukti_service || null,

      // 🔥 FIXED
      approved_by: newStatus === "selesai"
        ? user.id
        : existingData?.approved_by || null
  })
  .eq("id", id)
  .select("*")
  .single();
       
    if(error){
        alert("Gagal update: " + error.message);
        console.error(error);
        return;
    }
    try{
        const modalAmount = parseRupiah(document.getElementById("edit-modal-sparepart").value || "0");
        const modalOwner = document.getElementById("edit-sumber-modal-sparepart").value || "CEO";
        await syncOrderCapital(id, modalOwner, modalAmount);

        const paymentStatus = document.getElementById("edit-payment-status").value || "";
        const remaining = parseRupiah(document.getElementById("edit-remaining").value || "0");
        const teknisi = document.getElementById("edit-teknisi").value || "CEO";
        if(teknisi === "UJANG" && newStatus === "selesai" && (paymentStatus.toLowerCase() === "lunas" || remaining === 0)){
            await settleUjangOrder(id);
        }
        await loadUjangCapitalBalance();
    }catch(capitalError){
        console.error("Gagal sinkron modal/settlement UJANG:", capitalError);
        alert("Data service tersimpan, tetapi pencatatan modal UJANG gagal: " + (capitalError.message || capitalError));
        return;
    }

    let persistedOrder = savedOrder;
    if(collaboration.teknisi === "UJANG" || collaboration.sumber === "UJANG"){
        const { data: savedOverride, error: overrideError } = await client
            .from("service_order_collaboration_overrides")
            .upsert({
                service_order_id: id,
                teknisi: collaborationSnapshot.teknisi,
                sumber_pelanggan: collaborationSnapshot.sumber_pelanggan,
                partner_name_snapshot: collaborationSnapshot.partner_name_snapshot,
                persen_ujang: collaborationSnapshot.persen_ujang,
                persen_ceo: collaborationSnapshot.persen_ceo,
                updated_at: new Date().toISOString(),
                updated_by: user?.id || null
            }, { onConflict: "service_order_id" })
            .select("*")
            .single();

        if(overrideError){
            console.error("Gagal menyimpan snapshot override bagi hasil:", overrideError);
            alert("Data service tersimpan, tetapi snapshot bagi hasil gagal disimpan: " + overrideError.message);
            return;
        }

        const overrideMatchesPreview =
            savedOverride.teknisi === collaborationSnapshot.teknisi
            && savedOverride.sumber_pelanggan === collaborationSnapshot.sumber_pelanggan
            && savedOverride.partner_name_snapshot === collaborationSnapshot.partner_name_snapshot
            && Number(savedOverride.persen_ujang) === collaborationSnapshot.persen_ujang
            && Number(savedOverride.persen_ceo) === collaborationSnapshot.persen_ceo;
        if(!overrideMatchesPreview){
            console.error("Override bagi hasil yang dibaca kembali tidak cocok:", {
                expected: collaborationSnapshot,
                actual: savedOverride
            });
            alert("Data service tersimpan, tetapi snapshot bagi hasil khusus tidak cocok dengan preview. Periksa data override di Supabase.");
            return;
        }

        persistedOrder = { ...savedOrder, collaboration_override: savedOverride };
    }else{
        const { error: overrideDeleteError } = await client
            .from("service_order_collaboration_overrides")
            .delete()
            .eq("service_order_id", id);

        if(overrideDeleteError){
            console.error("Gagal menghapus override bagi hasil lama:", overrideDeleteError);
            alert("Data service tersimpan, tetapi override bagi hasil lama gagal diperbarui: " + overrideDeleteError.message);
            return;
        }
    }

    activeServiceOrder = persistedOrder;
    await loadOrders();
    closeDetailModal();
};
}

/* ================= Hitung Total Sparepart ================= */
function hitungTotalSparepart(){
  let total = 0;

  selectedParts.forEach(item=>{
    const harga = parseInt(item.harga) || 0;
    const qty   = parseInt(item.qty) || 0;

    total += harga * qty;
  });

  const field = document.getElementById("edit-total-sparepart");

  if(field){
    field.value = formatRupiahInput(total.toString());
  }
}

/* ================= Update QTY & Remove Part ================= */
function updateQty(index,value){
  let qty = parseInt(value);
  if(isNaN(qty) || qty < 1){
    qty = 1;
  }
  selectedParts[index].qty = qty;
  hitungTotalSparepart();
  renderSelectedParts();
}


function removePart(index){
  selectedParts.splice(index,1);
  renderSelectedParts();
  hitungTotalSparepart();
}

/* ================= HITUNG PEMBAYARAN (TOP) ================= */
function hitungPembayaran(){

const totalSebelumPpn = parseRupiah(document.getElementById("edit-total").value);
const ppn = document.getElementById("edit-include-ppn")?.checked
  ? Math.round(totalSebelumPpn * 0.11)
  : 0;
const total = totalSebelumPpn + ppn;
const paid = parseRupiah(document.getElementById("edit-amount-paid").value);
  const useTop = document.getElementById("edit-use-top")?.checked || false;
  const topDays = parseInt(document.getElementById("edit-top-days")?.value) || 0;

  let sisa = total - paid;
  if(sisa < 0) sisa = 0;

  let status = "Belum Lunas";
  let dueDate = null;

  if(paid >= total && total > 0){
    status = "Lunas";
  }
  else if(useTop && sisa > 0){
    const today = new Date();
    today.setDate(today.getDate() + topDays);
    dueDate = today.toISOString().split("T")[0];
  }

    document.getElementById("edit-remaining").value =
        formatRupiahInput(sisa.toString());
  document.getElementById("edit-payment-status").value = status;
  document.getElementById("edit-due-date").value = dueDate || "-";
}

/* ================= CARD STATISTIK FILTER ================= */
document.addEventListener("click", e => {
    const card = e.target.closest(".stat-filter-card");
    if(!card) return;

    currentStatFilter = card.dataset.statusFilter || "all";
    currentPage = 1;

    document.querySelectorAll(".stat-filter-card")
        .forEach(c => c.classList.toggle("active", c === card));

    loadOrders();
});

document.addEventListener("keydown", e => {
    const card = e.target.closest?.(".stat-filter-card");
    if(!card || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    card.click();
});

/* ================= TAB FILTER ================= */
document.addEventListener("click",e=>{
    if(!e.target.classList.contains("tab")) return;

    document.querySelectorAll(".tab")
        .forEach(t=>t.classList.remove("active"));

    e.target.classList.add("active");

    currentFilter = e.target.dataset.filter;

    currentPage = 1;
    
    loadOrders();
});

/* ================= DELETE ================= */
document.addEventListener("click",async e=>{
    if(!e.target.classList.contains("hapus")) return;

    const { data: sessionData } = await client.auth.getSession();
    const userId = sessionData.session.user.id;
    
    const { data: roleCheck } = await client
      .from("admin_users")
      .select("role")
      .eq("user_id", userId)
      .eq("is_active", true)
      .maybeSingle();
    
    if(roleCheck?.role !== "superadmin"){
      alert("Tidak punya akses.");
      return;
    }

    const id=e.target.dataset.id;
    if(!confirm("Hapus data ini?")) return;

    await client
        .from("service_orders")      
        .delete()
        .eq("id",id);

    loadOrders();
});

/* ================= UPDATE STATUS ================= */
document.addEventListener("change", async e => {

    if(!e.target.classList.contains("status-select")) return;

    const id = e.target.dataset.id;
    const val = e.target.value;

    /*
     * Ambil data service yang sedang diubah
     */
    const existingData = allOrders.find(o => o.id == id);

    if(!existingData){
        console.error("Data service tidak ditemukan:", id);
        return;
    }

    /*
     * Default:
     * pertahankan tanggal selesai yang sudah ada
     */
    let tanggalSelesai = existingData.tanggal_selesai || null;

    /*
     * Jika status BARU saja diubah menjadi selesai,
     * gunakan waktu saat ini sebagai tanggal selesai.
     *
     * Pengecekan berdasarkan status sebelumnya, bukan berdasarkan
     * ada/tidaknya tanggal_selesai. Ini juga memperbaiki data lama
     * yang tanggal selesainya sempat mengikuti tanggal masuk.
     */
    if(val === "selesai" && existingData.status !== "selesai"){
        tanggalSelesai = new Date().toISOString();
    }

    /*
     * Jika status dikembalikan dari selesai ke status lain,
     * tanggal selesai dikosongkan.
     *
     * Kalau kita ingin tanggal selesai tetap tersimpan sebagai
     * riwayat terakhir, bagian ini nanti bisa kita ubah.
     */
    if(val !== "selesai"){
        tanggalSelesai = null;
    }

    const { error } = await client
        .from("service_orders")
        .update({
            status: val,
            tanggal_selesai: tanggalSelesai
        })
        .eq("id", id);

    if(error){
        console.error("Gagal update status:", error);
        alert("Gagal mengubah status service.");
        return;
    }

    /*
     * Refresh tabel agar tanggal selesai langsung terlihat.
     */
    await loadOrders();
});

/* ================= SEARCH ================= */
document.getElementById("searchNama")
?.addEventListener("input", e => {

    currentSearch = e.target.value.trim();
    currentPage = 1;
    loadOrders();

});

/* ================= CHECK ALL ================= */
document.getElementById("checkAll")
?.addEventListener("change",e=>{
    document.querySelectorAll(".row-check")
        .forEach(cb=>cb.checked=e.target.checked);
});

/* ================= DELETE SELECTED ================= */
document.getElementById("hapusTerpilih")
?.addEventListener("click", async () => {

    const { data: sessionData } = await client.auth.getSession();
    const userId = sessionData.session.user.id;

    const { data: roleCheck } = await client
      .from("admin_users")
      .select("role")
      .eq("user_id", userId)
      .eq("is_active", true)
      .maybeSingle();

    if(roleCheck?.role !== "superadmin"){
        alert("Tidak punya akses hapus massal.");
        return;
    }

    const checked = [...document.querySelectorAll(".row-check:checked")];

    if (checked.length === 0) {
        alert("Pilih data dulu");
        return;
    }

    if (!confirm("Hapus semua data terpilih?")) return;

    const ids = checked.map(c => parseInt(c.dataset.id));

    const { error } = await client
        .from("service_orders")
        .delete()
        .in("id", ids);

    if (error) {
        alert("Gagal menghapus");
        return;
    }

    loadOrders();
});

/* ================= FILTER TANGGAL ================= */
document.getElementById("filterTanggal")
?.addEventListener("change", e => {

    currentDateFilter = e.target.value;
    currentPage = 1;
    loadOrders();

});

/* ================= CETAK DATA ================= */
document.getElementById("cetakTanggal")
?.addEventListener("click", () => {

    window.print();

});

/* ================= LOGOUT ================= */
async function logout(){

  if(!client) return;

  await client.auth.signOut();
  localStorage.removeItem("userRole");
  window.location.href = "login.html";
}

document.getElementById("logoutBtn")
?.addEventListener("click", logout);

/* ================= MOBILE NAV PREMIUM ================= */
document.addEventListener("DOMContentLoaded", function(){

  const toggle = document.getElementById("menuToggle");
  const nav = document.querySelector(".top-nav");
  const overlay = document.getElementById("navOverlay");

  if(!toggle || !nav || !overlay) return;

  function openNav(){
    nav.classList.add("active");
    overlay.classList.add("active");
    document.body.classList.add("nav-open");
  }

  function closeNav(){
    nav.classList.remove("active");
    overlay.classList.remove("active");
    document.body.classList.remove("nav-open");
  }

  toggle.addEventListener("click", function(e){
    e.stopPropagation();
    if(nav.classList.contains("active")){
      closeNav();
    } else {
      openNav();
    }
  });

  overlay.addEventListener("click", closeNav);

  document.querySelectorAll(".nav-btn").forEach(function(btn){
    btn.addEventListener("click", closeNav);
  });

});
