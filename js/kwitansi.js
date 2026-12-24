"use strict";

const client = window.supabaseClient;
const HISTORY_PAGE_SIZE = 10;
let serviceOrders = [];
let currentUser = null;
let activeReceipt = null;
let editingReceiptId = null;
let editingReceiptUnitsLocked = false;
let currentProfileSignatureUrl = "";
let receiptSignaturePromise = Promise.resolve({image:null,url:"",warning:""});
let historyPage = 1;
let historyTotal = 0;
const selectedReceiptIds = new Set();
const receiptSelectFields = "id,created_by,recipient_name,service_description,issuer_name,amount,amount_words,bank_name,bank_account,bank_holder,receipt_date,order_snapshots,company_name,company_address,company_phone,company_email,verification_token,created_at";

function rupiah(value){
    return "Rp " + Number(value || 0).toLocaleString("id-ID");
}

function escapeHtml(value){
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
    })[char]);
}

function orderFinancials(order){
    const subtotal = Number(order.total_sparepart || 0)
        + Number(order.transport || 0)
        + Number(order.jasa || 0);
    const includePpn = order.include_ppn === true
        || order.include_ppn === "true"
        || order.include_ppn === 1
        || order.include_ppn === "1";
    const ppn = includePpn
        || Number(order.amount_paid || 0) === subtotal + Math.round(subtotal * 0.11)
        ? Math.round(subtotal * 0.11)
        : 0;
    return {subtotal,ppn,total:subtotal + ppn};
}

function invoiceTotal(order){
    return orderFinancials(order).total;
}

function snapshotOrders(orders){
    return orders.map(order => {
        const financials = orderFinancials(order);
        return {
            id:order.id,
            nama:order.nama,
            kategori_perangkat:order.kategori_perangkat,
            tipe_model:order.tipe_model,
            sparepart:order.sparepart,
            problem:order.problem,
            subtotal:financials.subtotal,
            ppn:financials.ppn,
            total_invoice:financials.total
        };
    });
}

function describeOrders(orders){
    return orders.map(order => {
        const unit = [order.kategori_perangkat,order.tipe_model].filter(Boolean).join(" ");
        const details = getOrderParts(order);
        return [unit || `Unit service #${order.id}`,details.length ? details.join(", ") : order.problem || ""].filter(Boolean).join(" — ");
    }).join("\n");
}

function getOrderParts(order){
    try{
        const parts = Array.isArray(order.sparepart)
            ? order.sparepart
            : JSON.parse(order.sparepart && order.sparepart !== "Tidak ada" ? order.sparepart : "[]");
        return Array.isArray(parts) ? parts.map(part => String(part.nama || "").trim()).filter(Boolean) : [];
    }catch(error){
        console.error("Format detail service order tidak valid:", error);
        return [];
    }
}

function wordsUnderThousand(number){
    const words = ["","satu","dua","tiga","empat","lima","enam","tujuh","delapan","sembilan","sepuluh","sebelas"];
    if(number < 12) return words[number];
    if(number < 20) return words[number - 10] + " belas";
    if(number < 100) return words[Math.floor(number / 10)] + " puluh" + (number % 10 ? " " + words[number % 10] : "");
    if(number < 200) return "seratus" + (number % 100 ? " " + wordsUnderThousand(number % 100) : "");
    return words[Math.floor(number / 100)] + " ratus" + (number % 100 ? " " + wordsUnderThousand(number % 100) : "");
}

function terbilang(number){
    const amount = Math.floor(Number(number));
    if(!Number.isSafeInteger(amount) || amount < 0) return "";
    if(amount === 0) return "nol rupiah";

    const units = [
        {value:1_000_000_000_000_000, label:"kuadriliun"},
        {value:1_000_000_000_000, label:"triliun"},
        {value:1_000_000_000, label:"miliar"},
        {value:1_000_000, label:"juta"},
        {value:1_000, label:"ribu"}
    ];
    let remaining = amount;
    const segments = [];
    for(const unit of units){
        const count = Math.floor(remaining / unit.value);
        if(count){
            segments.push((unit.label === "ribu" && count === 1 ? "seribu" : wordsUnderThousand(count) + " " + unit.label));
            remaining %= unit.value;
        }
    }
    if(remaining) segments.push(wordsUnderThousand(remaining));
    return segments.join(" ") + " rupiah";
}

function todayLocal(){
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
}

function setStatus(message, success = false){
    const status = document.getElementById("receiptStatus");
    status.textContent = message;
    status.classList.toggle("success", success);
}

function orderCustomerKey(order){
    return `${String(order.nama || "").trim().toLowerCase()}|${String(order.phone || "").replace(/\D/g,"")}`;
}

function selectedOrders(){
    const selectedIds = new Set(
        Array.from(document.querySelectorAll(".order-check:checked")).map(input => String(input.value))
    );
    return serviceOrders.filter(order => selectedIds.has(String(order.id)));
}

function renderCustomerOptions(){
    const select = document.getElementById("customerSelect");
    const customerMap = new Map();
    serviceOrders.forEach(order => {
        const key = orderCustomerKey(order);
        if(!customerMap.has(key)){
            customerMap.set(key, {key, name:order.nama || "Pelanggan", phone:order.phone || ""});
        }
    });
    const customers = Array.from(customerMap.values());
    select.innerHTML = `<option value="">Pilih pelanggan</option>` + customers.map(customer =>
        `<option value="${escapeHtml(customer.key)}">${escapeHtml(customer.name)}${customer.phone ? ` · ${escapeHtml(customer.phone)}` : ""}</option>`
    ).join("");
    select.disabled = false;
    renderOrders();
}

function renderOrders(){
    const customerKey = document.getElementById("customerSelect").value;
    const rows = document.getElementById("orderRows");
    const orders = serviceOrders.filter(order => orderCustomerKey(order) === customerKey);
    if(!customerKey){
        rows.innerHTML = `<tr><td colspan="4">Pilih pelanggan untuk melihat order selesai.</td></tr>`;
        syncReceiptForm();
        return;
    }
    if(!orders.length){
        rows.innerHTML = `<tr><td colspan="4">Tidak ada order selesai untuk pelanggan ini.</td></tr>`;
        syncReceiptForm();
        return;
    }

    rows.innerHTML = orders.map(order => {
        const parts = getOrderParts(order);
        const label = [order.kategori_perangkat, order.tipe_model].filter(Boolean).join(" · ") || "Perangkat";
        const details = parts.length ? parts.join(", ") : (order.problem || "-");
        return `<tr>
            <td><input class="order-check" type="checkbox" value="${escapeHtml(order.id)}" aria-label="Pilih ${escapeHtml(label)}"></td>
            <td><strong>${escapeHtml(label)}</strong><small class="row-sub">${escapeHtml(order.nama || "")} · #${escapeHtml(order.id)}</small></td>
            <td>${escapeHtml(details)}</td>
            <td>${rupiah(invoiceTotal(order))}</td>
        </tr>`;
    }).join("");
    rows.querySelectorAll(".order-check").forEach(input => input.addEventListener("change", syncReceiptForm));
    syncReceiptForm();
}

function syncReceiptForm(){
    if(editingReceiptId && editingReceiptUnitsLocked){
        document.getElementById("createReceipt").disabled = false;
        return;
    }
    const orders = selectedOrders();
    if(editingReceiptId){
        document.getElementById("receiptAmount").value = orders.length
            ? String(orders.reduce((sum,order) => sum + invoiceTotal(order),0))
            : "";
        updateAmountWords();
        document.getElementById("createReceipt").disabled = orders.length === 0;
        return;
    }
    const customerName = orders[0]?.nama || "";
    const recipient = document.getElementById("recipientName");
    const amount = document.getElementById("receiptAmount");

    recipient.value = customerName;
    amount.value = orders.length ? String(orders.reduce((sum, order) => sum + invoiceTotal(order), 0)) : "";
    updateAmountWords();
    document.getElementById("createReceipt").disabled = orders.length === 0;
}

function selectedBankName(){
    const bank = document.getElementById("bankName").value;
    return bank === "__other__"
        ? document.getElementById("otherBankName").value.trim()
        : bank;
}

function setBankName(name){
    const select = document.getElementById("bankName");
    const knownBank = Array.from(select.options).some(option => option.value === name);
    select.value = knownBank ? name : "__other__";
    const otherField = document.getElementById("otherBankName");
    otherField.value = knownBank ? "" : name;
    otherField.required = !knownBank;
    document.getElementById("otherBankField").hidden = knownBank;
}

function setReceiptEditMode(receipt,unitsEditable){
    editingReceiptId = receipt.id;
    editingReceiptUnitsLocked = !unitsEditable;
    document.getElementById("createReceipt").textContent = "Simpan Perubahan";
    document.getElementById("createReceipt").disabled = unitsEditable && selectedOrders().length === 0;
    document.getElementById("cancelReceiptEdit").hidden = false;
    document.getElementById("customerSelect").disabled = editingReceiptUnitsLocked;
    document.querySelectorAll(".order-check").forEach(input => { input.disabled = editingReceiptUnitsLocked; });
}

function clearReceiptEditMode(){
    editingReceiptId = null;
    editingReceiptUnitsLocked = false;
    document.getElementById("createReceipt").textContent = "Simpan Kwitansi";
    document.getElementById("cancelReceiptEdit").hidden = true;
    document.getElementById("customerSelect").disabled = false;
    document.querySelectorAll(".order-check").forEach(input => { input.disabled = false; });
    syncReceiptForm();
}

function cancelReceiptEdit(){
    if(!editingReceiptId) return;
    clearReceiptEditMode();
    setStatus("Edit kwitansi dibatalkan.");
}

function updateAmountWords(){
    const amount = Number(document.getElementById("receiptAmount").value);
    document.getElementById("amountWords").textContent =
        Number.isSafeInteger(amount) && amount > 0 ? terbilang(amount) : "-";
}

function formatReceiptNumber(receipt){
    const date = String(receipt.receipt_date || receipt.created_at || todayLocal()).slice(0,10);
    const month = Number(date.slice(5,7));
    const romanMonths = ["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII"];
    return `${String(receipt.id).padStart(3,"0")}/CEO/${romanMonths[month - 1]}/${date.slice(0,4)}`;
}

function formatDate(value){
    if(!value) return "-";
    return new Date(`${String(value).slice(0,10)}T00:00:00`).toLocaleDateString("id-ID",{
        day:"numeric",month:"long",year:"numeric"
    });
}

function getPublicSignatureUrl(path){
    const value = String(path || "").trim();
    if(!value) return "";
    if(/^https?:\/\//i.test(value)) return value;
    const {data,error} = client.storage.from("signature_url").getPublicUrl(value);
    if(error) throw error;
    return data?.publicUrl || "";
}

async function loadReceiptSignature(receipt){
    const previewImage = document.getElementById("receiptSignatureImage");
    previewImage.hidden = true;
    previewImage.removeAttribute("src");
    if(!receipt.created_by) return {image:null,url:"",warning:""};

    try{
        let signaturePath = "";
        if(currentUser && String(receipt.created_by) === String(currentUser.id)){
            signaturePath = currentProfileSignatureUrl;
        }else{
            const {data,error} = await client.from("profiles")
                .select("signature_url")
                .eq("id",receipt.created_by)
                .maybeSingle();
            if(error) throw error;
            signaturePath = data?.signature_url || "";
        }

        const url = getPublicSignatureUrl(signaturePath);
        if(!url){
            return {image:null,url:"",warning:"Tanda tangan digital belum tersedia di profil penandatangan."};
        }

        const image = await new Promise((resolve,reject)=>{
            const loadedImage = new Image();
            loadedImage.crossOrigin = "anonymous";
            loadedImage.onload = ()=>resolve(loadedImage);
            loadedImage.onerror = ()=>reject(new Error("File tanda tangan tidak dapat dimuat."));
            loadedImage.src = url;
        });

        if(String(activeReceipt?.id) === String(receipt.id)){
            previewImage.crossOrigin = "anonymous";
            previewImage.onload = ()=>{ previewImage.hidden = false; };
            previewImage.onerror = ()=>{
                previewImage.hidden = true;
                console.error("Gagal menampilkan tanda tangan penandatangan.");
            };
            previewImage.src = url;
        }
        return {image,url,warning:""};
    }catch(error){
        console.error("Gagal memuat tanda tangan penandatangan:",error);
        return {image:null,url:"",warning:"Tanda tangan digital tidak dapat dimuat."};
    }
}

function renderReceipt(receipt){
    activeReceipt = receipt;
    document.getElementById("previewNumber").textContent = formatReceiptNumber(receipt);
    document.getElementById("previewRecipient").textContent = receipt.recipient_name;
    document.getElementById("previewWords").textContent = receipt.amount_words;
    document.getElementById("previewBank").innerHTML =
        `<strong>Rekening Bank</strong>${escapeHtml(receipt.bank_name)}<br>Nomor Rekening ${escapeHtml(receipt.bank_account)}<br>a.n ${escapeHtml(receipt.bank_holder)}`;
    document.getElementById("previewDate").textContent = `Jakarta, ${formatDate(receipt.receipt_date)}`;
    document.getElementById("previewIssuer").textContent = receipt.issuer_name || "CEO Part & Service";
    const snapshots = Array.isArray(receipt.order_snapshots) ? receipt.order_snapshots : [];
    const subtotal = snapshots.reduce((sum,snapshot) =>
        sum + Number(snapshot.total_invoice ?? (Number(snapshot.subtotal || 0) + Number(snapshot.ppn || 0))),0);
    const total = subtotal;
    document.getElementById("previewItems").innerHTML = snapshots.length ? snapshots.map((snapshot,index) => {
        const unit = [snapshot.kategori_perangkat,snapshot.tipe_model].filter(Boolean).join(" · ") || `Unit service #${snapshot.id}`;
        const parts = getOrderParts(snapshot);
        const detail = parts.length ? parts.join(", ") : String(snapshot.problem || "-");
        return `<tr>
            <td>${index + 1}</td>
            <td>${escapeHtml(unit)}</td>
            <td>${escapeHtml(detail)}</td>
            <td>${rupiah(snapshot.total_invoice || 0)}</td>
        </tr>`;
    }).join("") : `<tr><td colspan="4">Detail unit tidak tersedia.</td></tr>`;
    document.getElementById("previewSubtotal").textContent = rupiah(subtotal);
    document.getElementById("previewPaid").textContent = rupiah(receipt.amount);
    document.getElementById("previewTotal").textContent = rupiah(total);
    receiptSignaturePromise = loadReceiptSignature(receipt);
    receiptSignaturePromise.then(signature=>{
        if(signature.warning && String(activeReceipt?.id) === String(receipt.id)){
            setStatus(signature.warning);
        }
    });
    document.querySelector(".company-contact").innerHTML = `
        <strong>${escapeHtml(receipt.company_name || "CEO PART & SERVICE")}</strong>
        <span>${escapeHtml(receipt.company_address || "ITC Roxy Mas Lt.1 No.123 B, Jakarta Pusat 10150")}</span>
        <span>Telp. ${escapeHtml(receipt.company_phone || "0813-889-2098")}</span>
        <span>Email: ${escapeHtml(receipt.company_email || "ceoservicehp@gmail.com")}</span>`;
    const qrContainer = document.getElementById("verificationQr");
    const downloadButton = document.getElementById("downloadReceiptPdf");
    qrContainer.replaceChildren();
    if(receipt.verification_token && window.QRCode){
        downloadButton.disabled = true;
        const canvas = document.createElement("canvas");
        const verifyUrl = `${window.location.origin}/kwitansi-verifikasi.html?token=${encodeURIComponent(receipt.verification_token)}`;
        window.QRCode.toCanvas(canvas,verifyUrl,{width:120,margin:1},error=>{
            if(error){
                console.error("Gagal membuat QR verifikasi kwitansi:",error);
                qrContainer.textContent = "QR gagal dibuat";
                downloadButton.disabled = false;
                setStatus("QR verifikasi gagal dibuat. Kwitansi tetap dapat diunduh, tetapi perlu diperiksa ulang.",false);
                return;
            }
            qrContainer.appendChild(canvas);
            downloadButton.disabled = false;
        });
    }else{
        qrContainer.textContent = "QR verifikasi tidak tersedia";
        downloadButton.disabled = false;
        setStatus("QR verifikasi tidak tersedia. Periksa koneksi sebelum mengunduh.",false);
    }
    document.getElementById("previewPanel").hidden = false;
    document.getElementById("downloadReceiptPdf").hidden = false;
    document.getElementById("previewPanel").scrollIntoView({behavior:"smooth",block:"start"});
}

async function downloadReceiptPdf(){
    if(!activeReceipt) return setStatus("Belum ada kwitansi untuk diunduh.");
    if(!window.jspdf?.jsPDF || typeof window.jspdf.jsPDF.API.autoTable !== "function"){
        return setStatus("Library PDF belum termuat. Muat ulang halaman lalu coba lagi.");
    }

    const button = document.getElementById("downloadReceiptPdf");
    const receipt = activeReceipt;
    const signaturePromise = receiptSignaturePromise;
    const qrCanvas = document.querySelector("#verificationQr canvas");
    button.disabled = true;
    try{
        const signature = await signaturePromise;
        const {jsPDF} = window.jspdf;
        const pdf = new jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
        const pageWidth = 210;
        const margin = 14;
        const contentWidth = pageWidth - margin * 2;
        const footerY = 280;
        const snapshots = Array.isArray(receipt.order_snapshots) ? receipt.order_snapshots : [];
        const subtotal = snapshots.reduce((sum,snapshot) =>
            sum + Number(snapshot.total_invoice ?? (Number(snapshot.subtotal || 0) + Number(snapshot.ppn || 0))),0);
        const total = subtotal;
        const now = new Date();

        pdf.setProperties({
            title:`Kwitansi ${formatReceiptNumber(receipt)}`,
            subject:"Kwitansi Service — CEO PART & SERVICE",
            author:"CEO PART & SERVICE",
            creator:"ceo-servicehp.vercel.app"
        });

        pdf.setFont("helvetica","normal");
        pdf.setFontSize(8);
        pdf.setTextColor(75,85,90);
        pdf.text("Kwitansi Service — CEO Part & Service",margin,10);
        pdf.text(new Intl.DateTimeFormat("en-US",{
            month:"2-digit",day:"2-digit",year:"2-digit",hour:"numeric",minute:"2-digit",hour12:true
        }).format(now),pageWidth - margin,10,{align:"right"});

        pdf.setFont("helvetica","bold");
        pdf.setFontSize(18);
        pdf.setTextColor(31,111,120);
        pdf.text("CEO PART & SERVICE",margin,23);
        pdf.setFont("helvetica","normal");
        pdf.setFontSize(8);
        pdf.text("Cellular Engineering Officer",margin,28);

        const contactX = pageWidth - margin;
        const addressLines = pdf.splitTextToSize(
            receipt.company_address || "ITC Roxy Mas Lt.1 No.123 B, Jakarta Pusat 10150",
            88
        );
        const contactLines = [
            ...addressLines,
            `Telp. ${receipt.company_phone || "0813-889-2098"}`,
            `Email: ${receipt.company_email || "ceoservicehp@gmail.com"}`
        ];
        pdf.setFontSize(7.5);
        pdf.setTextColor(70,82,87);
        pdf.text(contactLines,contactX,21,{align:"right",lineHeightFactor:1.35});
        pdf.setDrawColor(31,111,120);
        pdf.setLineWidth(0.4);
        pdf.line(margin,35,pageWidth - margin,35);

        pdf.setFont("helvetica","bold");
        pdf.setFontSize(18);
        pdf.setTextColor(31,111,120);
        pdf.text("KWITANSI",pageWidth / 2,45,{align:"center"});
        pdf.setDrawColor(31,111,120);
        pdf.setLineWidth(0.3);
        pdf.line(pageWidth / 2 - 14,48,pageWidth / 2 + 14,48);
        pdf.setFontSize(11);
        pdf.setTextColor(35,47,51);
        pdf.text(formatReceiptNumber(receipt),pageWidth / 2,56,{align:"center"});

        let y = 66;
        const addLabeledText = (label,value)=>{
            pdf.setFont("helvetica","bold");
            pdf.setFontSize(9);
            pdf.setTextColor(55,67,71);
            pdf.text(label,margin,y);
            pdf.setFont("helvetica","normal");
            pdf.setTextColor(35,47,51);
            const lines = pdf.splitTextToSize(String(value || "-"),contentWidth - 37);
            pdf.text(lines,margin + 37,y);
            y += Math.max(5,lines.length * 4.2) + 2;
        };
        addLabeledText("Sudah diterima dari:",receipt.recipient_name);
        addLabeledText("Terbilang:",receipt.amount_words);

        pdf.setFont("helvetica","bold");
        pdf.setFontSize(9);
        pdf.setTextColor(35,47,51);
        pdf.text("Untuk pembayaran:",margin,y + 1);
        const rows = snapshots.length ? snapshots.map((snapshot,index)=>{
            const unit = [snapshot.kategori_perangkat,snapshot.tipe_model].filter(Boolean).join(" · ")
                || `Unit service #${snapshot.id}`;
            const parts = getOrderParts(snapshot);
            const detail = parts.length ? parts.join(", ") : String(snapshot.problem || "-");
            return [String(index + 1),unit,detail,rupiah(snapshot.total_invoice || 0)];
        }) : [["-","Detail unit tidak tersedia.","-","-"]];
        pdf.autoTable({
            startY:y + 4,
            margin:{left:margin,right:margin,bottom:22},
            head:[["No.","Unit / Model","Rincian service","Jumlah"]],
            body:rows,
            theme:"grid",
            styles:{
                font:"helvetica",fontSize:7.5,cellPadding:2.2,overflow:"linebreak",
                textColor:[40,50,54],lineColor:[220,229,232],lineWidth:0.15,valign:"top"
            },
            headStyles:{fillColor:[239,247,248],textColor:[49,91,97],fontStyle:"bold"},
            columnStyles:{
                0:{cellWidth:9,halign:"center"},
                1:{cellWidth:40},
                2:{cellWidth:90},
                3:{cellWidth:43,halign:"right"}
            }
        });

        let summaryY = pdf.lastAutoTable.finalY + 6;
        const summaryHeight = 27;
        const signatureGap = 8;
        const signatureCardHeight = 56;
        if(summaryY + summaryHeight + signatureGap + signatureCardHeight > footerY - 4){
            pdf.addPage();
            summaryY = 18;
        }

        pdf.setFont("helvetica","bold");
        pdf.setFontSize(8.5);
        pdf.setTextColor(31,111,120);
        pdf.text("Rekening Bank",margin,summaryY + 3);
        pdf.setFont("helvetica","normal");
        pdf.setFontSize(7.5);
        pdf.setTextColor(70,82,87);
        const bankLines = pdf.splitTextToSize(
            `${receipt.bank_name || "-"}\nNomor Rekening ${receipt.bank_account || "-"}\na.n ${receipt.bank_holder || "-"}`,
            82
        );
        pdf.text(bankLines,margin,summaryY + 8,{lineHeightFactor:1.4});

        const totalsX = pageWidth - margin - 88;
        const totalsRight = pageWidth - margin;
        let totalY = summaryY + 4;
        const addTotal = (label,value,emphasized=false)=>{
            pdf.setFont("helvetica",emphasized ? "bold" : "normal");
            pdf.setFontSize(emphasized ? 9 : 8);
            pdf.setTextColor(emphasized ? 31 : 55,emphasized ? 111 : 67,emphasized ? 120 : 71);
            pdf.text(label,totalsX,totalY);
            pdf.text(value,totalsRight,totalY,{align:"right"});
            totalY += emphasized ? 6.5 : 5.2;
        };
        addTotal("Subtotal",rupiah(subtotal));
        addTotal("Jumlah dibayar",rupiah(receipt.amount));
        pdf.setDrawColor(55,67,71);
        pdf.setLineWidth(0.2);
        pdf.line(totalsX,totalY + 1,totalsRight,totalY + 1);
        totalY += 6;
        addTotal("Total pembayaran",rupiah(total),true);

        const signY = Math.max(summaryY + summaryHeight, totalY) + signatureGap;
        pdf.setDrawColor(220,229,232);
        pdf.setLineWidth(0.35);
        pdf.roundedRect(margin,signY,contentWidth,signatureCardHeight,3,3,"S");
        pdf.line(pageWidth / 2,signY + 4,pageWidth / 2,signY + signatureCardHeight - 4);

        if(qrCanvas){
            pdf.addImage(qrCanvas.toDataURL("image/png"),"PNG",margin + 10,signY + 4,28,28);
        }else{
            pdf.setFont("helvetica","normal");
            pdf.setFontSize(7);
            pdf.setTextColor(110,110,110);
            pdf.text("QR verifikasi tidak tersedia",margin + 8,signY + 17);
        }
        pdf.setFont("helvetica","bold");
        pdf.setFontSize(8.5);
        pdf.setTextColor(31,111,120);
        pdf.text("Scan untuk Verifikasi",margin + 7,signY + 39);
        pdf.setFont("helvetica","normal");
        pdf.setFontSize(7.5);
        pdf.setTextColor(95,105,109);
        pdf.text("Validasi keaslian kwitansi",margin + 7,signY + 44);

        const signatureCenter = (pageWidth / 2 + pageWidth - margin) / 2;
        pdf.setFont("helvetica","normal");
        pdf.setFontSize(8);
        pdf.setTextColor(40,50,54);
        pdf.text(`Jakarta, ${formatDate(receipt.receipt_date)}`,signatureCenter,signY + 7,{align:"center"});
        pdf.setFontSize(9);
        pdf.text("Hormat Kami,",signatureCenter,signY + 14,{align:"center"});
        if(signature?.image){
            const imageFormat = /\.jpe?g(?:[?#]|$)|data:image\/jpe?g/i.test(signature.url) ? "JPEG" : "PNG";
            pdf.addImage(signature.image,imageFormat,signatureCenter - 18,signY + 15,36,14);
        }
        pdf.setTextColor(95,105,109);
        pdf.setDrawColor(90,100,103);
        pdf.line(signatureCenter - 32.5,signY + 31,signatureCenter + 32.5,signY + 31);
        pdf.setFont("helvetica","bold");
        pdf.setFontSize(12);
        pdf.setTextColor(31,111,120);
        pdf.text(receipt.issuer_name || "CEO Part & Service",signatureCenter,signY + 38,{align:"center"});
        pdf.setFont("helvetica","italic");
        pdf.setFontSize(8);
        pdf.setTextColor(95,105,109);
        pdf.text("Cellular Engineering Officer",signatureCenter,signY + 44,{align:"center"});

        const pageCount = pdf.internal.getNumberOfPages();
        for(let page = 1;page <= pageCount;page++){
            pdf.setPage(page);
            pdf.setDrawColor(220,229,232);
            pdf.setLineWidth(0.2);
            const footerRuleMargin = 45;
            pdf.line(footerRuleMargin,footerY,pageWidth - footerRuleMargin,footerY);
            pdf.setFont("helvetica","bold");
            pdf.setFontSize(8);
            pdf.setTextColor(65,75,79);
            pdf.text(
                "Terima kasih telah mempercayakan layanan Anda kepada CEO PART & SERVICE",
                pageWidth / 2,footerY + 4,{align:"center"}
            );
            pdf.setFont("helvetica","normal");
            pdf.setFontSize(7);
            pdf.text("ceo-servicehp.vercel.app",margin,footerY + 9);
            pdf.text(`Halaman ${page} dari ${pageCount}`,pageWidth - margin,footerY + 9,{align:"right"});
        }

        const safeRecipient = String(receipt.recipient_name || "Pelanggan")
            .replace(/[^a-zA-Z0-9]+/g,"_").replace(/^_+|_+$/g,"").slice(0,30) || "Pelanggan";
        const safeNumber = formatReceiptNumber(receipt).replace(/[\\/]/g,"-");
        pdf.save(`Kwitansi_${safeNumber}_${safeRecipient}.pdf`);
        setStatus(signature?.warning
            ? `PDF diunduh, tetapi ${signature.warning}`
            : "PDF kwitansi berhasil diunduh.",!signature?.warning);
    }catch(error){
        console.error("Gagal membuat PDF kwitansi:",error);
        setStatus(`Gagal membuat PDF kwitansi: ${error.message || "Terjadi kesalahan."}`);
    }finally{
        button.disabled = false;
    }
}

async function createReceipt(){
    const orders = selectedOrders();
    const isEditing = Boolean(editingReceiptId);
    const recipient = document.getElementById("recipientName").value.trim();
    const issuerName = document.getElementById("issuerName").value.trim();
    const amount = Number(document.getElementById("receiptAmount").value);
    const bankName = selectedBankName();
    const bankAccount = document.getElementById("bankAccount").value.trim();
    const bankHolder = document.getElementById("bankHolder").value.trim();
    const receiptDate = document.getElementById("receiptDate").value;

    if(!isEditing && !orders.length) return setStatus("Pilih minimal satu order service.");
    if(!recipient || !issuerName || !receiptDate) return setStatus("Nama penerima, penandatangan, dan tanggal wajib diisi.");
    if(!Number.isSafeInteger(amount) || amount <= 0) return setStatus("Jumlah pembayaran harus berupa angka rupiah lebih dari nol.");
    if(!bankName || !bankAccount || !bankHolder) return setStatus("Lengkapi nama bank, nomor rekening, dan nama pemilik rekening.");

    const button = document.getElementById("createReceipt");
    button.disabled = true;
    setStatus(isEditing ? "Menyimpan perubahan kwitansi..." : "Menyimpan kwitansi...");
    const payload = {
        recipient_name:recipient,
        issuer_name:issuerName,
        amount,
        amount_words:terbilang(amount),
        bank_name:bankName,
        bank_account:bankAccount,
        bank_holder:bankHolder,
        receipt_date:receiptDate
    };
    let result;
    if(isEditing){
        if(!editingReceiptUnitsLocked){
            if(!orders.length){
                button.disabled = false;
                return setStatus("Pilih minimal satu order service.");
            }
            payload.service_description = describeOrders(orders);
            payload.order_snapshots = snapshotOrders(orders);
        }
        result = await client.from("service_receipts")
            .update(payload)
            .eq("id",editingReceiptId)
            .select(receiptSelectFields)
            .single();
    }else{
        payload.service_description = describeOrders(orders);
        payload.order_snapshots = snapshotOrders(orders);
        payload.created_by = currentUser.id;
        result = await client.from("service_receipts").insert(payload)
            .select(receiptSelectFields)
            .single();
    }
    const {data,error} = result;

    if(error){
        console.error("Gagal menyimpan kwitansi:",error);
        setStatus(`Gagal ${isEditing ? "memperbarui" : "menyimpan"} kwitansi: ${error.message}`);
        button.disabled = false;
        return;
    }

    if(isEditing){
        editingReceiptId = null;
        editingReceiptUnitsLocked = false;
        button.textContent = "Simpan Kwitansi";
        button.disabled = selectedOrders().length === 0;
        document.getElementById("cancelReceiptEdit").hidden = true;
        document.getElementById("customerSelect").disabled = false;
        document.querySelectorAll(".order-check").forEach(input => { input.disabled = false; });
    }
    renderReceipt(data);
    setStatus(isEditing ? "Perubahan kwitansi tersimpan." : "Kwitansi tersimpan. Periksa pratinjau lalu unduh PDF.",true);
    await loadHistory(true);
}

function updateHistoryControls(){
    const totalPages = Math.max(1,Math.ceil(historyTotal / HISTORY_PAGE_SIZE));
    const checkboxes = Array.from(document.querySelectorAll("#receiptHistory [data-receipt-select]"));
    const selectedOnPage = checkboxes.filter(input => input.checked).length;
    const selectAll = document.getElementById("selectAllHistory");
    selectAll.checked = checkboxes.length > 0 && selectedOnPage === checkboxes.length;
    selectAll.indeterminate = selectedOnPage > 0 && selectedOnPage < checkboxes.length;

    const deleteButton = document.getElementById("deleteSelectedReceipts");
    deleteButton.textContent = `Hapus terpilih (${selectedReceiptIds.size})`;
    deleteButton.disabled = selectedReceiptIds.size === 0;
    document.getElementById("historyPageInfo").textContent = `Halaman ${historyPage} dari ${totalPages}`;
    document.getElementById("historyPrevious").disabled = historyPage <= 1;
    document.getElementById("historyNext").disabled = historyPage >= totalPages;
}

async function loadHistory(resetPage=false){
    if(resetPage) historyPage = 1;
    const body = document.getElementById("receiptHistory");
    const count = document.getElementById("historyCount");
    const {data,error,count:totalCount} = await client.from("service_receipts")
        .select("id,recipient_name,amount,receipt_date,created_at",{count:"exact"})
        .order("id",{ascending:false})
        .range((historyPage - 1) * HISTORY_PAGE_SIZE,historyPage * HISTORY_PAGE_SIZE - 1);
    if(error){
        console.error("Gagal memuat riwayat kwitansi:",error);
        count.textContent = "Gagal dimuat";
        body.innerHTML = `<tr><td colspan="7">Gagal memuat riwayat kwitansi.</td></tr>`;
        historyTotal = 0;
        updateHistoryControls();
        return;
    }
    historyTotal = Number(totalCount ?? data?.length ?? 0);
    count.textContent = `${historyTotal} kwitansi`;
    const totalPages = Math.max(1,Math.ceil(historyTotal / HISTORY_PAGE_SIZE));
    if(historyPage > totalPages){
        historyPage = totalPages;
        await loadHistory();
        return;
    }
    if(!data?.length){
        body.innerHTML = `<tr><td colspan="7">Belum ada kwitansi.</td></tr>`;
        updateHistoryControls();
        return;
    }
    body.innerHTML = data.map((receipt,index) => `<tr>
        <td><input class="history-select-row" type="checkbox" data-receipt-select data-receipt-id="${escapeHtml(receipt.id)}" aria-label="Pilih kwitansi ${escapeHtml(formatReceiptNumber(receipt))}" ${selectedReceiptIds.has(String(receipt.id)) ? "checked" : ""}></td>
        <td class="history-row-number">${(historyPage - 1) * HISTORY_PAGE_SIZE + index + 1}</td>
        <td>${escapeHtml(formatReceiptNumber(receipt))}</td>
        <td>${escapeHtml(formatDate(receipt.receipt_date))}</td>
        <td>${escapeHtml(receipt.recipient_name)}</td>
        <td>${rupiah(receipt.amount)}</td>
        <td class="history-actions">
            <button type="button" data-receipt-action="open" data-receipt-id="${escapeHtml(receipt.id)}">Buka</button>
            <button type="button" data-receipt-action="edit" data-receipt-id="${escapeHtml(receipt.id)}">Edit</button>
            <button type="button" class="danger" data-receipt-action="delete" data-receipt-id="${escapeHtml(receipt.id)}">Hapus</button>
        </td>
    </tr>`).join("");
    updateHistoryControls();
}

async function openSavedReceipt(id){
    if(editingReceiptId) clearReceiptEditMode();
    const {data,error} = await client.from("service_receipts")
        .select(receiptSelectFields)
        .eq("id",id)
        .single();
    if(error){
        console.error("Gagal membuka kwitansi:",error);
        return setStatus(`Gagal membuka kwitansi: ${error.message}`);
    }
    renderReceipt(data);
    animateReceiptPreviewOpen();
    setStatus("Kwitansi tersimpan siap diunduh.",true);
}

function animateReceiptPreviewOpen(){
    const preview = document.getElementById("previewPanel");
    preview.classList.remove("receipt-opening");
    void preview.offsetWidth;
    preview.classList.add("receipt-opening");
}

async function editSavedReceipt(id){
    if(editingReceiptId) clearReceiptEditMode();
    const {data,error} = await client.from("service_receipts")
        .select(receiptSelectFields)
        .eq("id",id)
        .single();
    if(error){
        console.error("Gagal memuat kwitansi untuk diedit:",error);
        return setStatus(`Gagal memuat kwitansi untuk diedit: ${error.message}`);
    }

    const snapshotIds = (Array.isArray(data.order_snapshots) ? data.order_snapshots : []).map(snapshot => String(snapshot.id));
    const matchingOrders = serviceOrders.filter(order => snapshotIds.includes(String(order.id)));
    const unitsEditable = snapshotIds.length > 0 && matchingOrders.length === snapshotIds.length;
    document.querySelectorAll(".order-check").forEach(input => { input.checked = false; });
    document.getElementById("customerSelect").value = "";
    if(unitsEditable){
        document.getElementById("customerSelect").value = orderCustomerKey(matchingOrders[0]);
        renderOrders();
        const selectedIds = new Set(snapshotIds);
        document.querySelectorAll(".order-check").forEach(input => {
            input.checked = selectedIds.has(String(input.value));
        });
    }else{
        renderOrders();
    }

    document.getElementById("recipientName").value = data.recipient_name || "";
    document.getElementById("issuerName").value = data.issuer_name || "";
    document.getElementById("receiptAmount").value = String(data.amount || "");
    document.getElementById("receiptDate").value = String(data.receipt_date || "").slice(0,10);
    setBankName(data.bank_name || "");
    document.getElementById("bankAccount").value = data.bank_account || "";
    document.getElementById("bankHolder").value = data.bank_holder || "";
    updateAmountWords();
    setReceiptEditMode(data,unitsEditable);
    renderReceipt(data);
    setStatus(unitsEditable
        ? `Mengedit kwitansi ${formatReceiptNumber(data)}. Unit dapat disesuaikan dari daftar order.`
        : `Mengedit kwitansi ${formatReceiptNumber(data)}. Order sumber tidak tersedia; snapshot unit dipertahankan.`,true);
    document.querySelector(".form-panel").scrollIntoView({behavior:"smooth",block:"start"});
}

async function deleteReceipt(id){
    if(!confirm("Hapus kwitansi ini secara permanen? Tindakan ini tidak dapat dibatalkan.")) return;
    const {error} = await client.from("service_receipts").delete().eq("id",id);
    if(error){
        console.error("Gagal menghapus kwitansi:",error);
        return setStatus(`Gagal menghapus kwitansi: ${error.message}`);
    }
    selectedReceiptIds.delete(String(id));
    if(String(activeReceipt?.id) === String(id)){
        activeReceipt = null;
        document.getElementById("previewPanel").hidden = true;
        document.getElementById("downloadReceiptPdf").hidden = true;
    }
    if(String(editingReceiptId) === String(id)) clearReceiptEditMode();
    setStatus("Kwitansi berhasil dihapus.",true);
    await loadHistory();
}

async function deleteSelectedReceipts(){
    const ids = Array.from(selectedReceiptIds);
    if(!ids.length) return;
    if(!confirm(`Hapus ${ids.length} kwitansi terpilih secara permanen? Tindakan ini tidak dapat dibatalkan.`)) return;

    const button = document.getElementById("deleteSelectedReceipts");
    button.disabled = true;
    let result;
    try{
        result = await client.from("service_receipts").delete().in("id",ids);
    }catch(error){
        console.error("Gagal menghapus kwitansi terpilih:",error);
        setStatus(`Gagal menghapus kwitansi terpilih: ${error.message || "Koneksi bermasalah."}`);
        updateHistoryControls();
        return;
    }
    const {error} = result;
    if(error){
        console.error("Gagal menghapus kwitansi terpilih:",error);
        setStatus(`Gagal menghapus kwitansi terpilih: ${error.message}`);
        updateHistoryControls();
        return;
    }

    ids.forEach(id => selectedReceiptIds.delete(String(id)));
    if(ids.includes(String(activeReceipt?.id))){
        activeReceipt = null;
        document.getElementById("previewPanel").hidden = true;
        document.getElementById("downloadReceiptPdf").hidden = true;
    }
    if(ids.includes(String(editingReceiptId))) clearReceiptEditMode();
    setStatus(`${ids.length} kwitansi berhasil dihapus.`,true);
    await loadHistory();
}

document.addEventListener("DOMContentLoaded",async()=>{
    if(!client){
        setStatus("Koneksi database belum siap.");
        return;
    }
    const {data:{user},error:userError} = await client.auth.getUser();
    if(userError || !user){
        window.location.href = "login.html";
        return;
    }
    const {data:admin,error:adminError} = await client.from("admin_users")
        .select("role,is_active").eq("user_id",user.id).maybeSingle();
    if(adminError || !admin || !admin.is_active || !["admin","superadmin"].includes(admin.role)){
        alert("Kwitansi hanya dapat dikelola oleh admin atau superadmin.");
        window.location.href = "keuangan.html";
        return;
    }
    currentUser = user;
    const {data:profile,error:profileError} = await client.from("profiles")
        .select("full_name,signature_url").eq("id",user.id).maybeSingle();
    if(profileError){
        console.error("Gagal memuat nama penandatangan:",profileError);
        setStatus(`Gagal memuat nama penandatangan: ${profileError.message}`);
    }else{
        document.getElementById("issuerName").value = profile?.full_name || "";
        try{
            currentProfileSignatureUrl = getPublicSignatureUrl(profile?.signature_url);
        }catch(error){
            console.error("Gagal membaca URL tanda tangan profil:",error);
            setStatus(`Gagal membaca URL tanda tangan profil: ${error.message}`);
        }
    }

    document.getElementById("receiptDate").value = todayLocal();
    document.getElementById("customerSelect").addEventListener("change",renderOrders);
    document.getElementById("receiptAmount").addEventListener("input",updateAmountWords);
    document.getElementById("createReceipt").addEventListener("click",createReceipt);
    document.getElementById("cancelReceiptEdit").addEventListener("click",cancelReceiptEdit);
    document.getElementById("bankName").addEventListener("change",event=>{
        const isOther = event.target.value === "__other__";
        const field = document.getElementById("otherBankField");
        const input = document.getElementById("otherBankName");
        field.hidden = !isOther;
        input.required = isOther;
        if(isOther) input.focus();
    });
    document.getElementById("downloadReceiptPdf").addEventListener("click",downloadReceiptPdf);
    document.getElementById("selectAllHistory").addEventListener("change",event=>{
        document.querySelectorAll("#receiptHistory [data-receipt-select]").forEach(input=>{
            const id = String(input.dataset.receiptId);
            if(event.target.checked){
                selectedReceiptIds.add(id);
                input.checked = true;
            }else{
                selectedReceiptIds.delete(id);
                input.checked = false;
            }
        });
        updateHistoryControls();
    });
    document.getElementById("receiptHistory").addEventListener("change",event=>{
        const checkbox = event.target.closest("[data-receipt-select]");
        if(!checkbox) return;
        const id = String(checkbox.dataset.receiptId);
        if(checkbox.checked) selectedReceiptIds.add(id);
        else selectedReceiptIds.delete(id);
        updateHistoryControls();
    });
    document.getElementById("deleteSelectedReceipts").addEventListener("click",deleteSelectedReceipts);
    document.getElementById("historyPrevious").addEventListener("click",()=>{
        if(historyPage > 1){
            historyPage--;
            loadHistory();
        }
    });
    document.getElementById("historyNext").addEventListener("click",()=>{
        const totalPages = Math.max(1,Math.ceil(historyTotal / HISTORY_PAGE_SIZE));
        if(historyPage < totalPages){
            historyPage++;
            loadHistory();
        }
    });
    document.getElementById("receiptHistory").addEventListener("click",event=>{
        const button = event.target.closest("[data-receipt-action]");
        if(!button) return;
        const id = button.dataset.receiptId;
        if(button.dataset.receiptAction === "open") openSavedReceipt(id);
        else if(button.dataset.receiptAction === "edit") editSavedReceipt(id);
        else if(button.dataset.receiptAction === "delete") deleteReceipt(id);
    });

    const {data:orders,error:ordersError} = await client.from("service_orders")
        .select("*").eq("status","selesai").order("tanggal_selesai",{ascending:false});
    if(ordersError){
        console.error("Gagal memuat order selesai:",ordersError);
        document.getElementById("orderRows").innerHTML = `<tr><td colspan="4">Gagal memuat daftar order service.</td></tr>`;
        setStatus(`Gagal memuat order service: ${ordersError.message}`);
        return;
    }
    serviceOrders = orders || [];
    const params = new URLSearchParams(window.location.search);
    const requestedOrder = params.get("order_id");
    renderCustomerOptions();
    if(requestedOrder){
        const order = serviceOrders.find(item => String(item.id) === requestedOrder);
        if(order){
            document.getElementById("customerSelect").value = orderCustomerKey(order);
            renderOrders();
            const checkbox = Array.from(document.querySelectorAll(".order-check"))
                .find(input => input.value === String(order.id));
            if(checkbox){
                checkbox.checked = true;
                syncReceiptForm();
            }
        }else{
            setStatus("Order dari pintasan Dapur tidak ditemukan atau belum berstatus selesai.");
        }
    }
    await loadHistory();
});
