/**
 * A thin strip on the dashboard of a DEMO site (when NEXT_PUBLIC_DEMO_EMAIL is set):
 * tells the visitor that everything here is sample data. Not shown on the real site.
 */
export function DemoBanner() {
  
  return (
    <p className="mb-5 rounded-2xl border border-warning/40 bg-warning/10 px-4 py-2 text-center text-[13px] font-medium">
      Demo version: all names, fees and numbers are sample data. Feel free to explore and change anything.
    </p>
  );
}

export default DemoBanner;
