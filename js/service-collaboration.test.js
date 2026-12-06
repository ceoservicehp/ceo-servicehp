"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const collaboration = require("./service-collaboration.js");

const firstSettings = {
    partner_name: "UJANG",
    partner_source_partner_percent: 60,
    partner_source_ceo_percent: 40,
    effective_at: "2026-12-01T00:00:00.000Z"
};
const laterSettings = {
    partner_name: "Mitra Baru",
    partner_source_partner_percent: 55,
    partner_source_ceo_percent: 35,
    effective_at: "2026-12-10T00:00:00.000Z"
};

test("uses the settings version effective when the service order was created", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-12-05T00:00:00.000Z",
        teknisi: "UJANG",
        sumber_pelanggan: "CEO"
    }, [firstSettings, laterSettings]);

    assert.equal(percentages.persenUjang, 40);
    assert.equal(percentages.persenCeo, 60);
    assert.equal(percentages.partnerName, "UJANG");
});

test("uses the latest settings for orders created after the latest setting takes effect", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-12-11T00:00:00.000Z",
        teknisi: "UJANG",
        sumber_pelanggan: "CEO"
    }, [firstSettings, laterSettings]);

    assert.equal(percentages.persenUjang, 35);
    assert.equal(percentages.persenCeo, 65);
    assert.equal(percentages.partnerName, "Mitra Baru");
});

test("replaces a stale saved split for an order created under the latest settings", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-12-11T00:00:00.000Z",
        teknisi: "UJANG",
        sumber_pelanggan: "UJANG",
        persen_ujang: 65,
        persen_ceo: 35
    }, [firstSettings, laterSettings]);

    assert.equal(percentages.persenUjang, 55);
    assert.equal(percentages.persenCeo, 45);
});

test("applies the partner-origin percentage and gives the remainder to CEO", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-12-05T00:00:00.000Z",
        teknisi: "UJANG",
        sumber_pelanggan: "UJANG"
    }, [firstSettings]);

    assert.equal(percentages.persenUjang, 60);
    assert.equal(percentages.persenCeo, 40);
});

test("gives CEO the larger share when technician is CEO and customer comes from UJANG", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-12-05T00:00:00.000Z",
        teknisi: "CEO",
        sumber_pelanggan: "UJANG",
        persen_ujang: 40,
        persen_ceo: 60
    }, [firstSettings]);

    assert.equal(percentages.persenUjang, 40);
    assert.equal(percentages.persenCeo, 60);
});

test("uses the saved customer source override when the service row has a stale source", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-12-05T00:00:00.000Z",
        teknisi: "CEO",
        sumber_pelanggan: "CEO",
        persen_ujang: 40,
        persen_ceo: 60,
        collaboration_override: {
            teknisi: "CEO",
            sumber_pelanggan: "UJANG",
            partner_name_snapshot: "UJANG",
            persen_ujang: 40,
            persen_ceo: 60
        }
    }, [firstSettings]);

    assert.equal(percentages.persenUjang, 40);
    assert.equal(percentages.persenCeo, 60);
});

test("keeps all profit for CEO when both technician and customer are CEO", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-12-05T00:00:00.000Z",
        teknisi: "CEO",
        sumber_pelanggan: "CEO"
    }, [firstSettings]);

    assert.equal(percentages.persenUjang, 0);
    assert.equal(percentages.persenCeo, 100);
});

test("keeps historical defaults for orders predating settings history", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-11-30T00:00:00.000Z",
        teknisi: "UJANG",
        sumber_pelanggan: "UJANG"
    }, [firstSettings]);

    assert.equal(percentages.persenUjang, 65);
    assert.equal(percentages.persenCeo, 35);
});

test("uses saved transaction percentages and partner name over later settings", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-12-05T00:00:00.000Z",
        teknisi: "UJANG",
        sumber_pelanggan: "UJANG",
        persen_ujang: 62,
        persen_ceo: 38,
        partner_name_snapshot: "UJANG"
    }, [firstSettings, laterSettings]);

    assert.equal(percentages.persenUjang, 62);
    assert.equal(percentages.persenCeo, 38);
    assert.equal(percentages.partnerName, "UJANG");
});

test("applies the latest settings to an old transaction only when explicitly requested", () => {
    const order = {
        created_at: "2026-12-05T00:00:00.000Z",
        teknisi: "UJANG",
        sumber_pelanggan: "UJANG",
        persen_ujang: 62,
        persen_ceo: 38,
        partner_name_snapshot: "UJANG"
    };

    const percentages = collaboration.getPercentages(order, [firstSettings, laterSettings], {
        useLatestSettings: true
    });

    assert.equal(percentages.persenUjang, 55);
    assert.equal(percentages.persenCeo, 45);
    assert.equal(percentages.partnerName, "Mitra Baru");
});

test("keeps an explicit per-order override after the database's base split differs", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-12-05T00:00:00.000Z",
        teknisi: "UJANG",
        sumber_pelanggan: "UJANG",
        persen_ujang: 65,
        persen_ceo: 35,
        collaboration_override: {
            teknisi: "UJANG",
            sumber_pelanggan: "UJANG",
            partner_name_snapshot: "UJANG",
            persen_ujang: 60,
            persen_ceo: 40
        }
    }, [firstSettings, laterSettings]);

    assert.equal(percentages.persenUjang, 60);
    assert.equal(percentages.persenCeo, 40);
    assert.equal(percentages.partnerName, "UJANG");
});

test("does not apply an override when the transaction assignment changes", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-12-05T00:00:00.000Z",
        teknisi: "UJANG",
        sumber_pelanggan: "CEO",
        persen_ujang: 40,
        persen_ceo: 60,
        collaboration_override: {
            teknisi: "UJANG",
            sumber_pelanggan: "UJANG",
            partner_name_snapshot: "UJANG",
            persen_ujang: 60,
            persen_ceo: 40
        }
    }, [firstSettings, laterSettings]);

    assert.equal(percentages.persenUjang, 40);
    assert.equal(percentages.persenCeo, 60);
});

test("attaches saved overrides to service orders by order id", async () => {
    const orders = [
        { id: 1093, teknisi: "UJANG" },
        { id: 1094, teknisi: "CEO" }
    ];
    const client = {
        from(table){
            assert.equal(table, "service_order_collaboration_overrides");
            return {
                select(columns){
                    assert.equal(columns.includes("persen_ujang"), true);
                    return {
                        async in(column, ids){
                            assert.equal(column, "service_order_id");
                            assert.deepEqual(ids, ["1093", "1094"]);
                            return {
                                data: [{
                                    service_order_id: "1093",
                                    teknisi: "UJANG",
                                    sumber_pelanggan: "UJANG",
                                    partner_name_snapshot: "UJANG",
                                    persen_ujang: "60.00",
                                    persen_ceo: "40.00"
                                }],
                                error: null
                            };
                        }
                    };
                }
            };
        }
    };

    const attached = await collaboration.attachOrderOverrides(client, orders);

    assert.equal(attached[0].collaboration_override.persen_ujang, "60.00");
    assert.equal(attached[1].collaboration_override, null);
});

test("uses the historical settings rate when an order's source is deliberately changed", () => {
    const percentages = collaboration.getPercentages({
        created_at: "2026-12-05T00:00:00.000Z",
        teknisi: "UJANG",
        sumber_pelanggan: "UJANG",
        persen_ujang: 60,
        persen_ceo: 40
    }, [firstSettings, laterSettings], { sumber: "CEO" });

    assert.equal(percentages.persenUjang, 40);
    assert.equal(percentages.persenCeo, 60);
});
