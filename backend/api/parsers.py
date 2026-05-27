import csv
import io
import json
import math
from datetime import datetime, timedelta
from decimal import Decimal
from django.utils import timezone
from .models import ActivityData, PlantCodeLookup

# Standard Airport Coordinates for Haversine Distance Fallback
AIRPORT_COORDINATES = {
    'SFO': (37.619, -122.375),
    'JFK': (40.640, -73.778),
    'LHR': (51.470, -0.454),
    'CDG': (49.009, 2.547),
    'SIN': (1.364, 103.991),
    'HND': (35.549, 139.779),
    'DEL': (28.556, 77.100),
    'FRA': (50.033, 8.567),
    'DXB': (25.253, 55.364),
    'Syd': (-33.946, 151.177),
    'SYD': (-33.946, 151.177),
    'AMS': (52.308, 4.764),
    'MUC': (48.353, 11.786),
}

def calculate_haversine_distance(lat1, lon1, lat2, lon2):
    """Calculate the great circle distance between two points on the Earth in kilometers."""
    R = 6371.0 # Earth radius in km
    lat1, lon1, lat2, lon2 = map(math.radians, [lat1, lon1, lat2, lon2])
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    a = math.sin(dlat / 2)**2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2)**2
    c = 2 * math.asin(math.sqrt(a))
    return R * c


def parse_sap_csv(csv_content, organization, job):
    """
    Parses a realistic semi-colon separated SAP ALV grid export.
    Supports German column headers, European number formatting, dates, and plant code checks.
    """
    # SAP column mapping: support German headers or standard abbreviations
    header_mapping = {
        'Einkaufsbelegnummer': 'ebeln',
        'EBELN': 'ebeln',
        'Positionsnummer': 'ebelp',
        'EBELP': 'ebelp',
        'Belegdatum': 'bedat',
        'BEDAT': 'bedat',
        'Materialnummer': 'matnr',
        'MATNR': 'matnr',
        'Bestellmenge': 'menge',
        'MENGE': 'menge',
        'Bestelleinheit': 'meins',
        'MEINS': 'meins',
        'Werk': 'werks',
        'WERKS': 'werks',
        'Netto-Wert': 'netwr',
        'NETWR': 'netwr',
    }

    # Standard clean up of lines
    lines = csv_content.splitlines()
    if not lines:
        raise ValueError("The uploaded CSV file is empty.")

    # SAP exports often have junk lines at the start or separators like "|".
    # Let's detect standard semi-colon or pipe or comma.
    first_line = lines[0]
    delimiter = ';'
    if '|' in first_line:
        delimiter = '|'
    elif ',' in first_line and ';' not in first_line:
        delimiter = ','

    # Parse CSV
    reader = csv.reader(lines, delimiter=delimiter)
    raw_rows = list(reader)
    if not raw_rows:
        raise ValueError("Could not parse any rows from the file.")

    # Find the header row (SAP exports might have 1-3 empty or decorative rows)
    header_index = 0
    headers = []
    for idx, row in enumerate(raw_rows):
        # Clean row cells
        cleaned_row = [cell.strip() for cell in row]
        # Check if this row contains recognizable SAP columns
        matched_cols = [header_mapping[h] for h in cleaned_row if h in header_mapping]
        if len(matched_cols) >= 3:
            headers = [header_mapping.get(h, h) for h in cleaned_row]
            header_index = idx
            break
            
    if not headers:
        # Fallback to the first non-empty row as headers and map what we can
        header_row = [cell.strip() for cell in raw_rows[0]]
        headers = [header_mapping.get(h, h.lower()) for h in header_row]
        header_index = 0

    activities_created = []
    
    for row_idx, row in enumerate(raw_rows[header_index + 1:]):
        # Skip decorative rows (SAP often has rows filled with dashes, e.g. "-----------------")
        if not row or all(cell.strip() == '' or cell.strip().startswith('-') for cell in row):
            continue

        # Map cells to header names
        row_data = {}
        for col_idx, cell in enumerate(row):
            if col_idx < len(headers):
                row_data[headers[col_idx]] = cell.strip()

        # Check for empty mandatory columns
        if not row_data.get('ebeln') or not row_data.get('matnr'):
            continue

        # Parse quantity and handle European format (e.g. 1.250,50 -> 1250.50)
        raw_qty_str = row_data.get('menge', '0')
        cleaned_qty_str = raw_qty_str.replace('.', '').replace(',', '.')
        try:
            raw_quantity = Decimal(cleaned_qty_str)
        except Exception:
            raw_quantity = Decimal('0')

        # Parse Net Value in European format
        raw_price_str = row_data.get('netwr', '0')
        cleaned_price_str = raw_price_str.replace('.', '').replace(',', '.')
        try:
            net_value = Decimal(cleaned_price_str)
        except Exception:
            net_value = Decimal('0')

        raw_unit = row_data.get('meins', 'ST') # ST = Stück (German for Piece)
        plant_code = row_data.get('werks', 'WERKS-UNKNOWN')
        material = row_data.get('matnr', '')
        
        # Parse Dates: handle SAP format "YYYYMMDD" or German format "DD.MM.YYYY"
        date_str = row_data.get('bedat', '')
        parsed_date = timezone.now()
        if date_str:
            try:
                if '.' in date_str: # DD.MM.YYYY
                    parsed_date = timezone.make_aware(datetime.strptime(date_str, '%d.%m.%Y'))
                elif len(date_str) == 8 and date_str.isdigit(): # YYYYMMDD
                    parsed_date = timezone.make_aware(datetime.strptime(date_str, '%Y%m%d'))
            except Exception:
                pass # keep timezone.now()

        # Validation checks
        validation_errors = []
        status = 'PENDING_REVIEW'

        # Query Plant Lookup
        facility_name = f"SAP Plant ({plant_code})"
        plant_lookup = PlantCodeLookup.objects.filter(organization=organization, plant_code=plant_code).first()
        if not plant_lookup:
            status = 'SUSPICIOUS'
            validation_errors.append(f"Unknown plant code '{plant_code}'. Facility location could not be verified.")
        else:
            facility_name = plant_lookup.facility_name

        # Scope, Category, and Carbon Factors based on SAP Material Numbers
        # Here we perform custom emission factors research mapping:
        # Stationary Combustion (Scope 1) vs Purchased Goods (Scope 3)
        if material.upper() in ['MAT-DIESEL', 'DIESEL', '500201']: # Diesel Fuel
            scope = 1
            category = 'Stationary Combustion - Diesel'
            # Diesel factor: 2.68 kg CO2e / liter
            normalized_unit = 'Liters'
            # Assume raw unit could be L (Liters) or GAL (Gallons). Let's normalize.
            if raw_unit.upper() in ['GAL', 'G']:
                normalized_quantity = raw_quantity * Decimal('3.78541')
            else:
                normalized_quantity = raw_quantity
            co2_emissions = normalized_quantity * Decimal('2.68')
            factor_desc = "EPA Stationary Combustion (2024): 2.68 kg CO2e per Liter of Diesel"
            description = f"Diesel combustion at {facility_name} (PO: {row_data.get('ebeln')})"
        elif material.upper() in ['MAT-NATGAS', 'NATGAS', 'G-9204']: # Natural Gas
            scope = 1
            category = 'Stationary Combustion - Natural Gas'
            # Natural gas factor: 1.88 kg CO2e per cubic meter (m3)
            normalized_unit = 'Standard Cubic Meters'
            normalized_quantity = raw_quantity # assuming m3
            co2_emissions = normalized_quantity * Decimal('1.88')
            factor_desc = "EPA Stationary Combustion (2024): 1.88 kg CO2e per Cubic Meter (m3)"
            description = f"Natural gas combustion at {facility_name} (PO: {row_data.get('ebeln')})"
        elif material.upper() in ['MAT-BENZIN', 'BENZIN']: # Gasoline
            scope = 1
            category = 'Mobile Combustion - Motor Gasoline'
            normalized_unit = 'Liters'
            if raw_unit.upper() in ['GAL', 'G']:
                normalized_quantity = raw_quantity * Decimal('3.78541')
            else:
                normalized_quantity = raw_quantity
            co2_emissions = normalized_quantity * Decimal('2.31')
            factor_desc = "EPA Mobile Combustion (2024): 2.31 kg CO2e per Liter of Gasoline"
            description = f"Gasoline fuel for fleet at {facility_name} (PO: {row_data.get('ebeln')})"
        else:
            # Default to Scope 3 Category 1: Purchased Goods and Services (Spend-based carbon mapping)
            scope = 3
            category = 'Purchased Goods and Services'
            normalized_unit = 'USD'
            # Let's assume standard spend mapping (0.85 kg CO2e per USD)
            normalized_quantity = net_value
            co2_emissions = normalized_quantity * Decimal('0.85')
            factor_desc = "DEFRA Spend-based emissions factor (2024): 0.85 kg CO2e per USD spend"
            description = f"Procured Goods: {material} at {facility_name} (PO: {row_data.get('ebeln')})"

        # Check for quantity and emission outliers (Suspicious)
        if raw_quantity <= 0:
            status = 'SUSPICIOUS'
            validation_errors.append("Quantity is zero or negative.")
        if co2_emissions > 100000: # > 100 metric tons CO2e is extremely high for a single line item
            status = 'SUSPICIOUS'
            validation_errors.append("Extremely high carbon footprint (>100 MT CO2e) detected for a single transaction.")

        # Create Activity Row
        ActivityData.objects.create(
            organization=organization,
            ingestion_job=job,
            source_row_index=row_idx,
            scope=scope,
            category=category,
            description=description,
            raw_quantity=raw_quantity,
            raw_unit=raw_unit,
            normalized_quantity=normalized_quantity,
            normalized_unit=normalized_unit,
            co2_emissions=co2_emissions,
            emission_factor_used=factor_desc,
            status=status,
            validation_errors=validation_errors,
            source_data_json=row_data,
            created_at=parsed_date
        )
        activities_created.append(row_data)

    return len(activities_created)


def parse_utility_csv(csv_content, organization, job):
    """
    Parses a PG&E-style utility portal billing CSV export.
    Supports billing periods spanning calendar months, performs pro-rata distribution to calendar months,
    checks for billing overlaps, and applies regional grid carbon factors.
    """
    lines = csv_content.splitlines()
    if not lines:
        raise ValueError("The uploaded CSV file is empty.")

    # Parse CSV (standard comma delimiter)
    reader = csv.reader(lines)
    raw_rows = list(reader)
    if not raw_rows:
        raise ValueError("Could not parse any rows from the file.")

    # Headers checking
    header_mapping = {
        'Account Number': 'account_no',
        'Account': 'account_no',
        'Meter Number': 'meter_no',
        'Meter': 'meter_no',
        'Start Date': 'start_date',
        'Service Start': 'start_date',
        'End Date': 'end_date',
        'Service End': 'end_date',
        'Usage (kWh)': 'usage_kwh',
        'Usage': 'usage_kwh',
        'kWh': 'usage_kwh',
        'Amount ($)': 'charges',
        'Charges': 'charges',
        'Cost': 'charges',
        'Tariff': 'tariff',
        'Rate Schedule': 'tariff'
    }

    # Find the header row
    header_index = 0
    headers = []
    for idx, row in enumerate(raw_rows):
        cleaned_row = [cell.strip() for cell in row]
        matched_cols = [header_mapping[h] for h in cleaned_row if h in header_mapping]
        if len(matched_cols) >= 3:
            headers = [header_mapping.get(h, h.lower().replace(' ', '_')) for h in cleaned_row]
            header_index = idx
            break

    if not headers:
        header_row = [cell.strip() for cell in raw_rows[0]]
        headers = [header_mapping.get(h, h.lower().replace(' ', '_')) for h in header_row]
        header_index = 0

    activities_created = []

    # Let's keep a history of parsed billing ranges in this run to identify intra-file overlaps,
    # as well as querying the database for existing billing ranges for this meter.
    parsed_ranges = []

    for row_idx, row in enumerate(raw_rows[header_index + 1:]):
        if not row or all(cell.strip() == '' for cell in row):
            continue

        row_data = {}
        for col_idx, cell in enumerate(row):
            if col_idx < len(headers):
                row_data[headers[col_idx]] = cell.strip()

        meter_no = row_data.get('meter_no', '')
        account_no = row_data.get('account_no', '')
        if not meter_no or not row_data.get('usage_kwh'):
            continue

        # Parse usage (kWh)
        try:
            raw_usage = Decimal(row_data.get('usage_kwh').replace(',', ''))
        except Exception:
            raw_usage = Decimal('0')

        # Parse charges
        try:
            charges = Decimal(row_data.get('charges', '0').replace('$', '').replace(',', ''))
        except Exception:
            charges = Decimal('0')

        # Parse start and end dates
        start_date_str = row_data.get('start_date', '')
        end_date_str = row_data.get('end_date', '')
        
        try:
            # support formats like "MM/DD/YYYY" or "YYYY-MM-DD"
            if '/' in start_date_str:
                start_date = datetime.strptime(start_date_str, '%m/%d/%Y').date()
                end_date = datetime.strptime(end_date_str, '%m/%d/%Y').date()
            else:
                start_date = datetime.strptime(start_date_str, '%Y-%m-%d').date()
                end_date = datetime.strptime(end_date_str, '%Y-%m-%d').date()
        except Exception:
            # skip row if dates are unparseable
            continue

        # Basic validations
        validation_errors = []
        status = 'PENDING_REVIEW'

        # Check for inverted dates
        if start_date >= end_date:
            status = 'SUSPICIOUS'
            validation_errors.append("Billing Start Date is after or equal to Billing End Date.")
            # force a 1-day difference to avoid division by zero
            end_date = start_date + timedelta(days=1)

        total_days = (end_date - start_date).days
        if total_days <= 0:
            total_days = 1

        # Check for date overlaps with previously loaded activity data for this meter
        # Querying existing approved or pending activity data
        overlap_found = False
        existing_activities = ActivityData.objects.filter(
            organization=organization,
            category='Purchased Electricity',
            source_data_json__meter_no=meter_no
        )
        for act in existing_activities:
            try:
                # get original dates from the source JSON
                s_date_str = act.source_data_json.get('start_date')
                e_date_str = act.source_data_json.get('end_date')
                if s_date_str and e_date_str:
                    if '/' in s_date_str:
                        s_date = datetime.strptime(s_date_str, '%m/%d/%Y').date()
                        e_date = datetime.strptime(e_date_str, '%m/%d/%Y').date()
                    else:
                        s_date = datetime.strptime(s_date_str, '%Y-%m-%d').date()
                        e_date = datetime.strptime(e_date_str, '%Y-%m-%d').date()
                    
                    # overlapping condition: max(start1, start2) < min(end1, end2)
                    if max(start_date, s_date) < min(end_date, e_date):
                        overlap_found = True
                        break
            except Exception:
                pass

        # check overlap in current upload file list
        for prev_start, prev_end, prev_meter in parsed_ranges:
            if prev_meter == meter_no and max(start_date, prev_start) < min(end_date, prev_end):
                overlap_found = True
                break

        if overlap_found:
            status = 'SUSPICIOUS'
            validation_errors.append(f"Overlapping billing period detected for meter '{meter_no}' across billing files.")

        parsed_ranges.append((start_date, end_date, meter_no))

        # Statistical Anomaly Check: if usage exceeds a set threshold (e.g. 20,000 kWh which is extremely high for typical portal meters)
        if raw_usage > 20000:
            status = 'SUSPICIOUS'
            validation_errors.append(f"High power usage detected: {raw_usage} kWh exceeds normal thresholds.")

        # PRO-RATA CALENDAR MONTH SPLITTING
        # E.g. Jan 15 to Feb 14 (30 days total).
        # We split consumption based on number of days in each calendar month!
        current_day = start_date
        month_shares = {} # maps (year, month) to number of days
        
        while current_day < end_date:
            key = (current_day.year, current_day.month)
            month_shares[key] = month_shares.get(key, 0) + 1
            current_day += timedelta(days=1)

        # Build normalized entries per calendar month
        # For our database representation, we will create one ActivityData row for each split month.
        # This gives clean calendar-aligned monthly emissions tracking!
        for (year, month), days in month_shares.items():
            share_ratio = Decimal(days) / Decimal(total_days)
            split_usage = raw_usage * share_ratio
            split_charges = charges * share_ratio
            
            # Regional emissions factor (Scope 2): PG&E is in California (CAMX grid subregion)
            # Factor: 0.20 kg CO2e / kWh
            # If the meter has a different tariff or facility, we could look up the subregion, 
            # but let's default to California eGRID factor (0.204 kg CO2e/kWh)
            grid_factor = Decimal('0.204')
            emissions = split_usage * grid_factor
            
            month_name = datetime(year, month, 1).strftime('%B %Y')
            description = f"Prorated purchased electricity for Meter {meter_no} (Account: {account_no}) - {month_name} ({days} days)"

            split_row_data = row_data.copy()
            split_row_data['proration_days'] = days
            split_row_data['proration_month'] = month_name
            split_row_data['split_usage'] = float(split_usage)

            ActivityData.objects.create(
                organization=organization,
                ingestion_job=job,
                source_row_index=row_idx,
                scope=2,
                category='Purchased Electricity',
                description=description,
                raw_quantity=raw_usage,
                raw_unit='kWh',
                normalized_quantity=split_usage,
                normalized_unit='kWh',
                co2_emissions=emissions,
                emission_factor_used=f"EPA eGRID (2024 CAMX region): {grid_factor} kg CO2e per kWh",
                status=status,
                validation_errors=validation_errors,
                source_data_json=split_row_data,
                created_at=timezone.make_aware(datetime(year, month, 15, 12, 0)) # mid-month timestamp
            )
        
        activities_created.append(row_data)

    return len(activities_created)


def parse_travel_json(json_content, organization, job):
    """
    Parses a simulated corporate travel API payload (from Concur/Navan).
    Loops through flight segments (resolving airport codes using the Haversine formula),
    hotel bookings (evaluating room-nights), and ground transportation rows.
    """
    try:
        data = json.loads(json_content)
    except Exception as e:
        raise ValueError(f"Invalid JSON format: {str(e)}")

    # We expect an array of bookings or itineraries
    bookings = data if isinstance(data, list) else data.get('bookings', [])
    if not bookings:
        raise ValueError("No travel bookings found in the JSON payload.")

    activities_created = 0

    for idx, booking in enumerate(bookings):
        segment_type = booking.get('type', '').upper()
        validation_errors = []
        status = 'PENDING_REVIEW'
        
        # Extract default timestamps
        booking_date_str = booking.get('date', '')
        parsed_date = timezone.now()
        if booking_date_str:
            try:
                parsed_date = timezone.make_aware(datetime.strptime(booking_date_str, '%Y-%m-%d'))
            except Exception:
                pass

        if segment_type == 'AIR' or segment_type == 'FLIGHT':
            # Flight segment
            dep = booking.get('departure_airport', '').upper().strip()
            arr = booking.get('arrival_airport', '').upper().strip()
            cabin = booking.get('cabin_class', 'Economy').capitalize() # Economy, Business, First
            flight_no = booking.get('flight_number', 'UA100')
            
            raw_dist = booking.get('distance_km')
            distance_km = Decimal('0')

            # Haversine distance calculation fallback
            source_of_distance = "Direct API Field"
            if raw_dist is not None:
                distance_km = Decimal(str(raw_dist))
            else:
                # Let's perform IATA coordinates lookup
                if dep in AIRPORT_COORDINATES and arr in AIRPORT_COORDINATES:
                    coord_dep = AIRPORT_COORDINATES[dep]
                    coord_arr = AIRPORT_COORDINATES[arr]
                    calc_dist = calculate_haversine_distance(coord_dep[0], coord_dep[1], coord_arr[0], coord_arr[1])
                    distance_km = Decimal(str(round(calc_dist, 2)))
                    source_of_distance = f"Estimated via Haversine calculation ({dep} -> {arr})"
                else:
                    # Fallback to general distance
                    distance_km = Decimal('1000.0')
                    source_of_distance = "Default Continental flight estimation (Airport coords missing)"
                    status = 'SUSPICIOUS'
                    validation_errors.append(f"Airport codes '{dep}' or '{arr}' coordinates missing. Used generic 1000 km fallback.")

            # Carbon factors based on cabin class (Scope 3 Category 6: Business Travel - Air)
            # DEFRA factors:
            # - Economy: 0.15 kg CO2e per km
            # - Business: 0.43 kg CO2e per km
            # - First: 0.60 kg CO2e per km
            if cabin == 'Business':
                factor = Decimal('0.43')
            elif cabin == 'First':
                factor = Decimal('0.60')
            else:
                cabin = 'Economy'
                factor = Decimal('0.15')

            emissions = distance_km * factor
            description = f"Flight segment {flight_no}: {dep} to {arr} ({cabin} Class) - Distance: {distance_km} km ({source_of_distance})"

            ActivityData.objects.create(
                organization=organization,
                ingestion_job=job,
                source_row_index=idx,
                scope=3,
                category='Business Travel - Flights',
                description=description,
                raw_quantity=distance_km,
                raw_unit='km',
                normalized_quantity=distance_km,
                normalized_unit='pkm', # Passenger Kilometers
                co2_emissions=emissions,
                emission_factor_used=f"DEFRA Business Travel (2024 Air - {cabin}): {factor} kg CO2e per passenger-kilometer",
                status=status,
                validation_errors=validation_errors,
                source_data_json=booking,
                created_at=parsed_date
            )
            activities_created += 1

        elif segment_type == 'HOTEL':
            # Hotel stay
            hotel_name = booking.get('hotel_name', 'Enterprise Hotel')
            nights = booking.get('room_nights')
            country = booking.get('country_code', 'US').upper().strip()
            city = booking.get('city', 'New York')

            if nights is None:
                # Calculate from checkin/checkout dates
                checkin_str = booking.get('check_in')
                checkout_str = booking.get('check_out')
                try:
                    ch_in = datetime.strptime(checkin_str, '%Y-%m-%d').date()
                    ch_out = datetime.strptime(checkout_str, '%Y-%m-%d').date()
                    nights = (ch_out - ch_in).days
                except Exception:
                    nights = 1 # default
                    status = 'SUSPICIOUS'
                    validation_errors.append("Invalid check-in/check-out dates. Defaulted to 1 room-night.")

            # Scope 3 Category 6: Hotel stays
            # DEFRA factors by country:
            # - US hotel: 20.4 kg CO2e per room-night
            # - DE (Germany) hotel: 14.8 kg CO2e per room-night
            # - GB (United Kingdom) hotel: 11.2 kg CO2e per room-night
            # - Other: 18.0 kg CO2e per room-night
            if country == 'US':
                factor = Decimal('20.4')
            elif country in ['DE', 'GER']:
                factor = Decimal('14.8')
            elif country in ['GB', 'UK']:
                factor = Decimal('11.2')
            else:
                factor = Decimal('18.0')

            emissions = Decimal(str(nights)) * factor
            description = f"Hotel accommodation: {hotel_name} in {city}, {country} ({nights} room-nights)"

            ActivityData.objects.create(
                organization=organization,
                ingestion_job=job,
                source_row_index=idx,
                scope=3,
                category='Business Travel - Hotels',
                description=description,
                raw_quantity=Decimal(str(nights)),
                raw_unit='nights',
                normalized_quantity=Decimal(str(nights)),
                normalized_unit='room-nights',
                co2_emissions=emissions,
                emission_factor_used=f"DEFRA Business Travel (2024 Hotel - {country}): {factor} kg CO2e per room-night",
                status=status,
                validation_errors=validation_errors,
                source_data_json=booking,
                created_at=parsed_date
            )
            activities_created += 1

        elif segment_type in ['CAR', 'GROUND', 'TAXI']:
            # Ground transportation
            provider = booking.get('provider', 'Rental Car')
            dist_miles = booking.get('distance_miles')
            spend = booking.get('spend_amount')

            if dist_miles is not None:
                # Distance-based mobile emissions
                raw_qty = Decimal(str(dist_miles))
                # Convert miles to km (1 mile = 1.60934 km)
                normalized_qty = raw_qty * Decimal('1.60934')
                # Average medium car factor: 0.17 kg CO2e per km
                factor = Decimal('0.17')
                emissions = normalized_qty * factor
                factor_desc = "DEFRA (2024 Passenger Car Medium): 0.17 kg CO2e per Kilometer"
                description = f"Ground Transport ({provider}): {dist_miles} miles ({normalized_qty:.2f} km)"
                raw_unit = 'miles'
                norm_unit = 'km'
            else:
                # Spend-based carbon mapping
                raw_qty = Decimal(str(spend or 0))
                normalized_qty = raw_qty
                # Spend factor: 0.22 kg CO2e per USD spend
                factor = Decimal('0.22')
                emissions = normalized_qty * factor
                factor_desc = "Spend-based emissions factor: 0.22 kg CO2e per USD ground transport spend"
                description = f"Ground Transport spend ({provider}): ${spend:.2f} USD"
                raw_unit = 'USD'
                norm_unit = 'USD'

            if raw_qty <= 0:
                status = 'SUSPICIOUS'
                validation_errors.append("Ground transport quantity or spend is zero or negative.")

            ActivityData.objects.create(
                organization=organization,
                ingestion_job=job,
                source_row_index=idx,
                scope=3,
                category='Business Travel - Ground',
                description=description,
                raw_quantity=raw_qty,
                raw_unit=raw_unit,
                normalized_quantity=normalized_qty,
                normalized_unit=norm_unit,
                co2_emissions=emissions,
                emission_factor_used=factor_desc,
                status=status,
                validation_errors=validation_errors,
                source_data_json=booking,
                created_at=parsed_date
            )
            activities_created += 1

    return activities_created
