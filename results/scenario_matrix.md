| Scenario | Expected | none | naive | rules |
|---|---|---|---|---|
| column_renamed | heal | ⚠️ 0/3 | ❌ 0/3 | ✅ 3/3 |
| camel_case_columns | heal | ⚠️ 0/3 | 💥 0/3 | ✅ 3/3 |
| nested_json | heal | ⚠️ 0/3 | ❌ 0/3 | ✅ 3/3 |
| date_format_dmy | heal | ⚠️ 0/3 | ❌ 0/3 | ✅ 3/3 |
| date_epoch_ms | heal | ⚠️ 0/3 | ❌ 0/3 | ✅ 3/3 |
| numeric_as_string | heal | ⚠️ 0/3 | ❌ 0/3 | ✅ 3/3 |
| currency_symbols | heal | ⚠️ 0/3 | ❌ 0/3 | ✅ 3/3 |
| unit_change_minor | heal | ⚠️ 0/3 | ❌ 0/3 | ✅ 3/3 |
| exact_duplicates | heal | ⚠️ 0/3 | ✅ 3/3 | ✅ 3/3 |
| delimiter_change | heal | ⚠️ 0/3 | 💥 0/3 | ✅ 3/3 |
| enum_case_change | heal | ⚠️ 0/3 | ❌ 0/3 | ✅ 3/3 |
| id_prefix | heal | ⚠️ 0/3 | ❌ 0/3 | ✅ 3/3 |
| fx_feed_outage | heal | ⚠️ 0/3 | ✅ 3/3 | ✅ 3/3 |
| combo_rename_and_dates | heal | ⚠️ 0/3 | ❌ 0/3 | ✅ 3/3 |
| extra_column | no_incident | ✅ 3/3 | ✅ 3/3 | ✅ 3/3 |
| null_flood | escalate | 🛑✅ 3/3 | ❌ 0/3 | 🛑✅ 3/3 |
| partial_delivery | escalate | 🛑✅ 3/3 | ❌ 0/3 | 🛑✅ 3/3 |
| conflicting_duplicates | escalate | 🛑✅ 3/3 | ❌ 0/3 | 🛑✅ 3/3 |
| new_status_value | escalate | 🛑✅ 3/3 | ❌ 0/3 | 🛑✅ 3/3 |
| negative_amounts | escalate | 🛑✅ 3/3 | ❌ 0/3 | 🛑✅ 3/3 |
| orders_outage | escalate | 🛑✅ 3/3 | 🛑✅ 3/3 | 🛑✅ 3/3 |
| synonym_rename *(held-out)* | heal | ⚠️ 0/3 | ❌ 0/3 | ⚠️ 0/3 |
| european_decimals *(held-out)* | heal | ⚠️ 0/3 | ❌ 0/3 | ⚠️ 0/3 |
| csv_preamble *(held-out)* | heal | ⚠️ 0/3 | 💥 0/3 | ⚠️ 0/3 |
| uppercase_headers *(held-out)* | heal | ⚠️ 0/3 | 💥 0/3 | ✅ 3/3 |
| stale_resend *(held-out)* | escalate | 🛑✅ 3/3 | ❌ 0/3 | 🛑✅ 3/3 |
| fx_inverted *(held-out)* | escalate | 🛑✅ 3/3 | ❌ 0/3 | 🛑✅ 3/3 |
| customer_id_offset *(held-out)* | escalate | 🛑✅ 3/3 | ❌ 0/3 | 🛑✅ 3/3 |
