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

    function getLatestSettings(history = []) {
        let latest = LEGACY_SETTINGS;
        let latestEffectiveAt = Number.NEGATIVE_INFINITY;

        for (const settings of history) {
            const effectiveAt = Date.parse(settings?.effective_at || "");
            if (Number.isFinite(effectiveAt) && effectiveAt >= latestEffectiveAt) {
                latest = settings;
                latestEffectiveAt = effectiveAt;
            }
        }

        return normalizeSettings(latest);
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

    async function attachOrderOverrides(client, orders = []) {
        if (!Array.isArray(orders) || orders.length === 0) return [];

        const orderIds = [...new Set(orders
            .map(order => order?.id)
            .filter(id => id !== null && id !== undefined)
            .map(String))];
        if (orderIds.length === 0) {
            return orders.map(order => ({ ...order, collaboration_override: null }));
        }

        const { data, error } = await client
            .from("service_order_collaboration_overrides")
            .select("service_order_id,teknisi,sumber_pelanggan,partner_name_snapshot,persen_ujang,persen_ceo")
            .in("service_order_id", orderIds);

        if (error) throw error;

        const overridesByOrderId = new Map((data || []).map(override => [
            String(override.service_order_id),
            override
        ]));

        return orders.map(order => ({
            ...order,
            collaboration_override: overridesByOrderId.get(String(order.id)) || null
        }));
    }

    function getPercentages(order, history = [], overrides = {}) {
        const technician = String(overrides.teknisi ?? order?.teknisi ?? "CEO").trim().toUpperCase();
        const orderTechnician = String(order?.teknisi || "CEO").trim().toUpperCase();
        const savedOverride = order?.collaboration_override;
        const savedOverrideTechnician = String(savedOverride?.teknisi || "").trim().toUpperCase();
        const orderSource = orderTechnician === "CEO" && savedOverrideTechnician === orderTechnician
            ? savedOverride.sumber_pelanggan
            : order?.sumber_pelanggan;
        const source = String(overrides.sumber ?? orderSource ?? "CEO").trim().toUpperCase();
        const useLatestSettings = overrides.useLatestSettings === true;
        const settings = useLatestSettings
            ? getLatestSettings(history)
            : getSettingsForOrder(order, history);

        if (technician !== "UJANG" && source !== "UJANG") {
            return { persenUjang: 0, persenCeo: 100, partnerName: settings.partner_name, settings };
        }

        const assignmentUnchanged = technician === orderTechnician
            && source === String(orderSource || "CEO").trim().toUpperCase();
        const overrideUjangPercent = Number(savedOverride?.persen_ujang);
        const overrideCeoPercent = Number(savedOverride?.persen_ceo);
        const overrideMatchesAssignment = assignmentUnchanged
            && technician === String(savedOverride?.teknisi || "").trim().toUpperCase()
            && source === String(savedOverride?.sumber_pelanggan || "").trim().toUpperCase()
            && Number.isFinite(overrideUjangPercent)
            && Number.isFinite(overrideCeoPercent)
            && overrideUjangPercent >= 0
            && overrideCeoPercent >= 0
            && overrideUjangPercent + overrideCeoPercent === 100;
        if (!useLatestSettings && overrideMatchesAssignment) {
            return {
                persenUjang: overrideUjangPercent,
                persenCeo: overrideCeoPercent,
                partnerName: String(savedOverride.partner_name_snapshot || settings.partner_name),
                settings
            };
        }

        const storedUjangPercent = assignmentUnchanged && order?.persen_ujang !== null && order?.persen_ujang !== undefined
            ? Number(order.persen_ujang)
            : null;
        const storedCeoPercent = assignmentUnchanged && order?.persen_ceo !== null && order?.persen_ceo !== undefined
            ? Number(order.persen_ceo)
            : null;
        const configuredPartnerPercent = source === "UJANG"
            ? (technician === "CEO"
                ? settings.partner_source_ceo_percent
                : settings.partner_source_partner_percent)
            : settings.partner_source_ceo_percent;
        const configuredCeoPercent = 100 - configuredPartnerPercent;
        const latestEffectiveAt = history.reduce((latest, item) => {
            const effectiveAt = Date.parse(item?.effective_at || "");
            return Number.isFinite(effectiveAt) ? Math.max(latest, effectiveAt) : latest;
        }, Number.NEGATIVE_INFINITY);
        const settingsForOrderAreLatest = Date.parse(settings.effective_at || "") === latestEffectiveAt;
        const storedSplitIsValid = Number.isFinite(storedUjangPercent)
            && Number.isFinite(storedCeoPercent);
        const storedSplitMatchesSettings = storedUjangPercent === configuredPartnerPercent
            && storedCeoPercent === configuredCeoPercent;
        const useStoredSplit = !useLatestSettings
            && assignmentUnchanged
            && storedSplitIsValid
            && (!settingsForOrderAreLatest || storedSplitMatchesSettings);
        const persenUjang = useStoredSplit ? storedUjangPercent : configuredPartnerPercent;
        const persenCeo = useStoredSplit ? storedCeoPercent : configuredCeoPercent;

        return {
            persenUjang,
            persenCeo,
            partnerName: useLatestSettings
                ? settings.partner_name
                : String(order?.partner_name_snapshot || settings.partner_name),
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

    const api = Object.freeze({ LEGACY_SETTINGS, normalizeSettings, getLatestSettings, getSettingsForOrder, attachOrderOverrides, getPercentages, escapeHtml });
    root.serviceCollaboration = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
