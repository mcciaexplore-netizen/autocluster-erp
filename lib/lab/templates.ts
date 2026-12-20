/**
 * The two raw data sheet templates that come with the app (Settings > Lab work can change them and add more): the Salt Spray sheet
 * (form ACDRI/ENV/F-19 as given by ACDRI) and the General sheet. Only the layout is here: the form number, issue number and dates
 * of each are typed in Settings (they start empty). db/manual/2026-12-lab-module.sql holds the same definitions (a test compares them).
 */
import type { TemplateDefinition } from "./types";

export const SALT_SPRAY_CODE = "salt_spray";
export const GENERAL_CODE = "general";

export const SALT_SPRAY_NAME = "Salt Spray";
export const GENERAL_NAME = "General";

export const SALT_SPRAY: TemplateDefinition = {
  headerFields: [
    { key: "date", label: "Date", type: "date", source: "today" },
    { key: "test_name", label: "Test name", type: "text", source: "testName" },
    { key: "standard", label: "Test method / standard", type: "text", source: "standard" },
    { key: "customer_name", label: "Customer name", type: "text", source: "customerName" },
    { key: "sample_description", label: "Sample description", type: "longtext" },
    { key: "sample_count", label: "Number of samples", type: "number", source: "sampleCount" },
    { key: "equipment", label: "Equipment used", type: "equipment" },
    { key: "inward_no", label: "Inward number", type: "text", source: "inwardNo" },
    { key: "start_date", label: "Start date", type: "date", source: "startDate" },
    { key: "end_date", label: "End date", type: "date", source: "endDate" },
    { key: "email_date", label: "Email date", type: "date" },
    { key: "report_no", label: "Report number", type: "text", source: "reportNo" },
  ],
  testFields: [
    { key: "cleaning_before", label: "Sample cleaning before the test", type: "longtext" },
    { key: "salt_solution", label: "Salt solution", type: "text" },
    { key: "support_method", label: "Method of supporting the sample", type: "text" },
    { key: "protection_description", label: "Description of protection of the sample", type: "longtext" },
    { key: "cleaning_after", label: "Sample cleaning after the test", type: "longtext" },
    { key: "exposure_period", label: "Exposure period", type: "text" },
  ],
  tables: [
    {
      key: "observations",
      title: "Test observations",
      columns: [
        { key: "test_hours", label: "Test hours", unit: "h", type: "number" },
        { key: "observation", label: "Test observation", type: "text" },
        { key: "air_pressure", label: "Air saturation tower pressure", unit: "psi", type: "number", min: 12, max: 18 },
        { key: "tower_temp", label: "Temperature of air saturation tower", unit: "°C", type: "number", min: 46, max: 49 },
        { key: "zone_temp", label: "Temperature of exposure zone", unit: "°C", type: "number", min: 33, max: 37 },
        { key: "collected_near", label: "Collected, vessel 1 (near)", unit: "ml/h", type: "number", min: 1, max: 2 },
        { key: "collected_far", label: "Collected, vessel 2 (far away)", unit: "ml/h", type: "number", min: 1, max: 2 },
        { key: "specific_gravity", label: "Specific gravity at 25 °C", type: "number", min: 1.029, max: 1.036 },
        { key: "ph", label: "pH at 20 to 26 °C", type: "number", min: 6.5, max: 7.2 },
      ],
    },
    {
      key: "part_results",
      title: "Part results over the test duration",
      columns: [
        { key: "part_no", label: "Part number", type: "text" },
        { key: "after_24", label: "After 24 hours", type: "text" },
        { key: "after_48", label: "After 48 hours", type: "text" },
      ],
    },
  ],
};

export const GENERAL: TemplateDefinition = {
  headerFields: [
    { key: "date", label: "Date", type: "date", source: "today" },
    { key: "test_name", label: "Test name", type: "text", source: "testName" },
    { key: "inward_no", label: "Inward number", type: "text", source: "inwardNo" },
    { key: "standard", label: "Test method / standard", type: "text", source: "standard" },
    { key: "start_date", label: "Start date", type: "date", source: "startDate" },
    { key: "customer_name", label: "Customer name", type: "text", source: "customerName" },
    { key: "end_date", label: "End date", type: "date", source: "endDate" },
    { key: "sample_description", label: "Sample description", type: "longtext" },
    { key: "sample_count", label: "Number of samples", type: "number", source: "sampleCount" },
    { key: "tested_by", label: "Tested by", type: "signer" },
    { key: "equipment", label: "Equipment used", type: "equipment" },
    { key: "checked_by", label: "Checked by", type: "signer" },
    { key: "approved_by", label: "Approved by", type: "signer" },
  ],
  testFields: [
    { key: "objective", label: "Objective of the test", type: "longtext" },
    { key: "acceptance_criteria", label: "Acceptance criteria", type: "longtext" },
    { key: "test_condition", label: "Test condition", type: "longtext" },
  ],
  tables: [
    {
      key: "observations",
      title: "Test log",
      columns: [
        { key: "on", label: "Date", type: "date" },
        { key: "start", label: "Start time", type: "time" },
        { key: "end", label: "End time", type: "time" },
        { key: "total_hours", label: "Total hours", unit: "h", calc: "totalHours" },
        { key: "cumulative_hours", label: "Cumulative hours", unit: "h", calc: "cumulativeHours" },
      ],
    },
    {
      key: "annexure",
      title: "Annexure",
      columns: [
        { key: "on", label: "Date", type: "date" },
        { key: "start", label: "Start time", type: "time" },
        { key: "end", label: "End time", type: "time" },
        { key: "total_hours", label: "Total hours", unit: "h", calc: "totalHours" },
        { key: "cumulative_hours", label: "Cumulative hours", unit: "h", calc: "cumulativeHours" },
      ],
    },
  ],
};

export const DEFAULT_TEMPLATES = [
  { code: SALT_SPRAY_CODE, name: SALT_SPRAY_NAME, isGeneral: false, sortOrder: 20, definition: SALT_SPRAY },
  { code: GENERAL_CODE, name: GENERAL_NAME, isGeneral: true, sortOrder: 10, definition: GENERAL },
] as const;
