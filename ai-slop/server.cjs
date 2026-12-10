// Beach Resort Booking System
const express = require('express');
const path = require('path');
const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let bookings = [];
let cottages = [
  { id: 1, name: 'Cottage 1', price: 1000 },
  { id: 2, name: 'Cottage 2', price: 1500 },
  { id: 3, name: 'Cottage 3', price: 2000 },
];

// Calculate price
function calculatePrice(cottage, checkIn, checkOut) {
  const days = (new Date(checkOut) - new Date(checkIn)) / (1000 * 60 * 60 * 24);
  return cottage.price * days;
}

// Create booking
function createBooking(data) {
  const cottage = cottages.find((c) => c.id == data.cottageId);
  const booking = {
    id: bookings.length + 1,
    name: data.name,
    cottageId: data.cottageId,
    checkIn: data.checkIn,
    checkOut: data.checkOut,
    guests: data.guests,
    total: calculatePrice(cottage, data.checkIn, data.checkOut),
    status: 'confirmed',
  };
  bookings.push(booking);
  return booking;
}

app.get('/api/cottages', (req, res) => res.json(cottages));
app.get('/api/bookings', (req, res) => res.json(bookings));
app.post('/api/bookings', (req, res) => {
  const booking = createBooking(req.body);
  res.json({ success: true, booking });
});
app.delete('/api/bookings/:id', (req, res) => {
  bookings = bookings.filter((b) => b.id != req.params.id);
  res.json({ success: true });
});

const ADMIN_PASSWORD = 'admin123';
app.post('/api/login', (req, res) => {
  if (req.body.password == ADMIN_PASSWORD) res.json({ success: true });
  else res.json({ success: false });
});

if (require.main === module) app.listen(4000, () => console.log('Server running on port 4000'));

module.exports = { app, createBooking, calculatePrice, _reset: () => { bookings = []; } };
