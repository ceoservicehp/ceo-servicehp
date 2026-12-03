"use strict";

(function (root) {
    const LEGACY_SETTINGS = Object.freeze({
        partner_name: "UJANG",
        partner_source_partner_percent: 65,
        partner_source_ceo_percent: 50,
        effective_at: null
    });

    function normalizeSettings(settings) {
        return {
            partner_name: String(settings?.partner_name || LEGACY_SETTINGS.partner_name).trim(),
            partner_source_partner_percent: Number(settings?.partner_source_partner_percent ?? LEGACY_SETTINGS.partner_source_partner_percent),
            partner_source_ceo_percent: Number(settings?.partner_source_ceo_percent ?? LEGACY_SETTINGS.partner_source_ceo_percent),
            effective_at: settings?.effective_at || null
        };
    }

    function getSettingsForOrder(order, history = []) {
        const createdAt = Date.parse(order?.created_at || "");
        if (!Number.isFinite(createdAt)) return LEGACY_SETTINGS;

        let applicable = LEGACY_SETTINGS;
        let latestEffectiveAt = Number.NEGATIVE_INFINITY;

        for (const settings of history) {
            const effectiveAt = Date.parse(settings?.effective_at || "");
            if (Number.isFinite(effectiveAt) && effectiveAt <= createdAt && effectiveAt >= latestEffectiveAt) {
                applicable = settings;
                latestEffectiveAt = effectiveAt;
            }
        }

        return normalizeSettings(applicable);
    }

    function getPercentages(order, history = [], overrides = {}) {
        const technician = String(overrides.teknisi ?? order?.teknisi ?? "CEO").trim().toUpperCase();
        const source = String(overrides.sumber ?? order?.sumber_pelanggan ?? "CEO").trim().toUpperCase();
        const settings = getSettingsForOrder(order, history);

        if (technician !== "UJANG") {
            return { persenUjang: 0, persenCeo: 100, partnerName: settings.partner_name, settings };
        }

        const assignmentUnchanged = technician === String(order?.teknisi || "CEO").trim().toUpperCase()
            && source === String(order?.sumber_pelanggan || "CEO").trim().toUpperCase();
        const storedUjangPercent = assignmentUnchanged && order?.persen_ujang !== null && order?.persen_ujang !== undefined
            ? Number(order.persen_ujang)
            : null;
        const storedCeoPercent = assignmentUnchanged && order?.persen_ceo !== null && order?.persen_ceo !== undefined
            ? Number(order.persen_ceo)
            : null;
        const configuredPartnerPercent = source === "UJANG"
            ? settings.partner_source_partner_percent
            : settings.partner_source_ceo_percent;
        const persenUjang = storedUjangPercent ?? configuredPartnerPercent;
        const persenCeo = storedCeoPercent ?? (100 - persenUjang);

        return {
            persenUjang,
            persenCeo,
            partnerName: String(order?.partner_name_snapshot || settings.partner_name),
            settings
        };
    }

    function escapeHtml(value = "") {
        return String(value).replace(/[&<>'"]/g, character => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            "'": "&#39;",
            "\"": "&quot;"
        }[character]));
    }

    const api = Object.freeze({ LEGACY_SETTINGS, normalizeSettings, getSettingsForOrder, getPercentages, escapeHtml });
    root.serviceCollaboration = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
