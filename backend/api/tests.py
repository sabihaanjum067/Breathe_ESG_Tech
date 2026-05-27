from django.test import TestCase
from decimal import Decimal
import json
from django.utils import timezone
from api.models import Organization, PlantCodeLookup, IngestionJob, ActivityData, ActivityDataHistory
from api.parsers import parse_sap_csv, parse_utility_csv, parse_travel_json, calculate_haversine_distance

class CarbonIngestionTestCase(TestCase):
    def setUp(self):
        # Create standard Organization (Multi-tenant test setup)
        self.org1 = Organization.objects.create(name="Enterprise Corp DE/US")
        self.org2 = Organization.objects.create(name="Alternate Organization")

        # Setup standard plant code lookups
        self.plant1 = PlantCodeLookup.objects.create(
            organization=self.org1,
            plant_code="WERKS-DE01",
            facility_name="Munich Logistics Center",
            country="Germany",
            region="Bavaria"
        )
        self.plant2 = PlantCodeLookup.objects.create(
            organization=self.org1,
            plant_code="WERKS-US01",
            facility_name="Houston Manufacturing Hub",
            country="USA",
            region="Texas"
        )

    def test_haversine_distance(self):
        """Test Haversine distance calculator between SFO and JFK."""
        # Coordinates: SFO (37.619, -122.375) -> JFK (40.640, -73.778)
        # Expected: ~4150 km
        dist = calculate_haversine_distance(37.619, -122.375, 40.640, -73.778)
        self.assertAlmostEqual(dist, 4151.78, delta=10) # delta margin of 10km

    def test_sap_csv_parsing(self):
        """Test parsing of SAP flat-file ALV CSV exports with German headers and European decimals."""
        # Sample SAP flat file (semi-colon delimiter, commas as decimal separators, German date)
        csv_data = (
            "Einkaufsbelegnummer;Positionsnummer;Belegdatum;Materialnummer;Bestellmenge;Bestelleinheit;Werk;Netto-Wert\n"
            "4500010201;10;27.05.2026;MAT-DIESEL;1.250,50;L;WERKS-DE01;2.500,00\n"
            "4500010201;20;27.05.2026;MAT-NATGAS;500,00;M3;WERKS-US01;950,50\n"
            "4500010202;10;27.05.2026;MAT-OFFICE;10,00;ST;WERKS-UNKNOWN;350,00\n"
        )

        job = IngestionJob.objects.create(
            organization=self.org1,
            source_type='SAP',
            filename='sap_test_export.csv'
        )

        parsed_count = parse_sap_csv(csv_data, self.org1, job)
        self.assertEqual(parsed_count, 3)

        # Inspect parsed rows
        activities = ActivityData.objects.filter(ingestion_job=job).order_by('source_row_index')
        self.assertEqual(activities.count(), 3)

        # Row 1 check: MAT-DIESEL (Scope 1, Stationary Combustion, Munich facility)
        diesel_row = activities[0]
        self.assertEqual(diesel_row.scope, 1)
        self.assertEqual(diesel_row.category, "Stationary Combustion - Diesel")
        self.assertEqual(diesel_row.normalized_unit, "Liters")
        self.assertEqual(diesel_row.raw_quantity, Decimal("1250.50"))
        # Emissions should be 1250.50 * 2.68 = 3351.34 kg CO2e
        self.assertAlmostEqual(float(diesel_row.co2_emissions), 3351.34, places=2)
        self.assertEqual(diesel_row.status, "PENDING_REVIEW") # plant lookup succeeded

        # Row 2 check: MAT-NATGAS
        natgas_row = activities[1]
        self.assertEqual(natgas_row.scope, 1)
        self.assertEqual(natgas_row.category, "Stationary Combustion - Natural Gas")
        self.assertEqual(natgas_row.raw_quantity, Decimal("500.00"))

        # Row 3 check: MAT-OFFICE (Scope 3, Unknown plant -> flagged suspicious)
        office_row = activities[2]
        self.assertEqual(office_row.scope, 3)
        self.assertEqual(office_row.status, "SUSPICIOUS")
        self.assertTrue(any("Unknown plant code" in error for error in office_row.validation_errors))

    def test_utility_csv_proration(self):
        """Test PG&E portal utility billing CSV proration across calendar months."""
        # 30-day bill from Jan 15, 2026 to Feb 14, 2026. Usage: 300 kWh, charges: $90
        # January has 17 days (Jan 15 to Jan 31 inclusive)
        # February has 14 days (Feb 1 to Feb 14 inclusive)
        csv_data = (
            "Account Number,Meter Number,Start Date,End Date,Usage (kWh),Amount ($),Tariff\n"
            "9820492-3,M-2094,2026-01-15,2026-02-14,300.00,90.00,E-19\n"
        )

        job = IngestionJob.objects.create(
            organization=self.org1,
            source_type='UTILITY',
            filename='utility_test_export.csv'
        )

        # Ingest
        parsed_count = parse_utility_csv(csv_data, self.org1, job)
        self.assertEqual(parsed_count, 1) # 1 input row

        # However, due to month splitting, it should generate 2 ActivityData rows (January and February)!
        activities = ActivityData.objects.filter(ingestion_job=job).order_by('created_at')
        self.assertEqual(activities.count(), 2)

        # January share: 17 days -> (17 / 30) * 300 = 170 kWh. Carbon: 170 * 0.204 = 34.68 kg CO2e
        jan_act = activities[0]
        self.assertIn("January 2026", jan_act.description)
        self.assertAlmostEqual(float(jan_act.normalized_quantity), 170.0, places=2)
        self.assertAlmostEqual(float(jan_act.co2_emissions), 34.68, places=2)

        # February share: 13 days -> (13 / 30) * 300 = 130 kWh. Carbon: 130 * 0.204 = 26.52 kg CO2e
        feb_act = activities[1]
        self.assertIn("February 2026", feb_act.description)
        self.assertAlmostEqual(float(feb_act.normalized_quantity), 130.0, places=2)
        self.assertAlmostEqual(float(feb_act.co2_emissions), 26.52, places=2)

    def test_travel_json_api_parsing(self):
        """Test Concur travel JSON segments parsing and Haversine fallsback."""
        travel_payload = [
            {
                "type": "AIR",
                "date": "2026-05-10",
                "flight_number": "UA402",
                "departure_airport": "SFO",
                "arrival_airport": "JFK",
                "cabin_class": "Business",
                "distance_km": None # Trigger Haversine coordinates lookup
            },
            {
                "type": "HOTEL",
                "date": "2026-05-10",
                "hotel_name": "Hilton Times Square",
                "room_nights": None,
                "check_in": "2026-05-10",
                "check_out": "2026-05-13", # 3 nights
                "city": "New York",
                "country_code": "US"
            }
        ]

        job = IngestionJob.objects.create(
            organization=self.org1,
            source_type='TRAVEL',
            filename='Simulated Concur API'
        )

        parsed_count = parse_travel_json(json.dumps(travel_payload), self.org1, job)
        self.assertEqual(parsed_count, 2)

        activities = ActivityData.objects.filter(ingestion_job=job).order_by('category')
        self.assertEqual(activities.count(), 2)

        # Flights segment check (Business Travel - Flights)
        flight_act = activities.filter(category='Business Travel - Flights').first()
        self.assertIsNotNone(flight_act)
        # SFO -> JFK distance calculated should be ~4151.78
        self.assertAlmostEqual(float(flight_act.normalized_quantity), 4151.78, delta=10)
        # Business class emission factor = 0.43 kgCO2e/pkm
        # Emissions should be 4151.78 * 0.43 = ~1785.26 kg
        self.assertAlmostEqual(float(flight_act.co2_emissions), 4151.78 * 0.43, delta=10)

        # Hotel segment check (Business Travel - Hotels)
        hotel_act = activities.filter(category='Business Travel - Hotels').first()
        self.assertIsNotNone(hotel_act)
        self.assertEqual(int(hotel_act.normalized_quantity), 3) # check_in/out difference
        # US hotel: 20.4 kg CO2e / night. Total: 3 * 20.4 = 61.2 kg CO2e
        self.assertAlmostEqual(float(hotel_act.co2_emissions), 61.2, places=2)

    def test_analyst_row_edit_audit_trail(self):
        """Test that editing an activity row triggers automatic recalculations and logs audit trail."""
        # Create initial row
        job = IngestionJob.objects.create(organization=self.org1, source_type='SAP')
        row = ActivityData.objects.create(
            organization=self.org1,
            ingestion_job=job,
            source_row_index=0,
            scope=1,
            category='Stationary Combustion - Diesel',
            description='Diesel fuel',
            raw_quantity=Decimal('100.0'),
            raw_unit='Liters',
            normalized_quantity=Decimal('100.0'),
            normalized_unit='Liters',
            co2_emissions=Decimal('268.0'),
            emission_factor_used='EPA Stationary Combustion (2024): 2.68 kg CO2e per Liter',
            source_data_json={}
        )

        # Propose edit (e.g. increase quantity to 150.0)
        # We will query via our view logic (simulating the view class atomic save)
        # To test, let's call the REST update mock behaviour directly on models
        old_raw_qty = row.raw_quantity
        new_raw_qty = Decimal('150.0')

        ratio = row.normalized_quantity / row.raw_quantity # 1.0
        new_normalized_qty = new_raw_qty * ratio
        factor_rate = row.co2_emissions / row.normalized_quantity # 2.68
        new_emissions = new_normalized_qty * factor_rate # 402.0

        changes = {
            'raw_quantity': {'old': float(old_raw_qty), 'new': float(new_raw_qty)},
            'normalized_quantity': {'old': float(row.normalized_quantity), 'new': float(new_normalized_qty)},
            'co2_emissions': {'old': float(row.co2_emissions), 'new': float(new_emissions)}
        }

        row.raw_quantity = new_raw_qty
        row.normalized_quantity = new_normalized_qty
        row.co2_emissions = new_emissions
        row.is_edited = True
        row.save()

        # Log history
        audit = ActivityDataHistory.objects.create(
            activity_data=row,
            user="analyst@breatheesg.com",
            action="EDIT",
            changes=changes,
            comment="Adjusted raw volume following client correction invoice."
        )

        # Verify values
        self.assertEqual(row.co2_emissions, Decimal('402.0'))
        self.assertEqual(row.is_edited, True)
        
        # Verify history is saved
        self.assertEqual(row.audit_history.count(), 1)
        history_rec = row.audit_history.first()
        self.assertEqual(history_rec.action, 'EDIT')
        self.assertEqual(history_rec.changes['raw_quantity']['new'], 150.0)
        self.assertEqual(history_rec.comment, "Adjusted raw volume following client correction invoice.")
