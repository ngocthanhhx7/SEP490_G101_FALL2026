import { HomePage } from './HomePage.jsx';

export function PhoneHomePage({ loadCatalog, productApi }) {
  return <HomePage loadCatalog={loadCatalog} productApi={productApi} showBookingResume />;
}
