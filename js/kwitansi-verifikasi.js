"use strict";

document.addEventListener("DOMContentLoaded",async()=>{
    const result = document.getElementById("result");
    const client = window.supabaseClient;
    const token = new URLSearchParams(window.location.search).get("token");

    if(!client){
        result.textContent = "Koneksi verifikasi tidak tersedia.";
        result.className = "error";
        return;
    }
    if(!token){
        result.textContent = "Token verifikasi tidak ditemukan.";
        result.className = "error";
        return;
    }

    const {data,error} = await client.rpc("verify_service_receipt",{p_token:token});
    if(error){
        console.error("Gagal memverifikasi kwitansi:",error);
        result.textContent = "Verifikasi tidak dapat dilakukan saat ini.";
        result.className = "error";
        return;
    }

    const receipt = Array.isArray(data) ? data[0] : data;
    if(!receipt){
        result.textContent = "Kwitansi tidak valid atau tidak ditemukan.";
        result.className = "error";
        return;
    }

    const number = document.createElement("p");
    number.textContent = `Nomor kwitansi: ${receipt.receipt_number}`;
    const date = document.createElement("p");
    date.textContent = `Tanggal: ${new Date(`${receipt.receipt_date}T00:00:00`).toLocaleDateString("id-ID",{day:"numeric",month:"long",year:"numeric"})}`;
    const amount = document.createElement("p");
    amount.textContent = `Jumlah: Rp ${Number(receipt.amount).toLocaleString("id-ID")}`;
    const valid = document.createElement("p");
    valid.className = "success";
    valid.textContent = "Kwitansi terdaftar dan valid ✓";
    result.replaceChildren(number,date,amount,valid);
});
