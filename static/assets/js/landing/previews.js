/**
 * Hand-drawn miniature interfaces, one per application type. They illustrate an idea; they are not AMSEA output.
 * The items in them are the sample data from the reference designs.
 */
const seats = (n, taken, mine) => Array.from({ length: n }, (_, i) => `<i class="${taken.includes(i) ? 'x' : mine.includes(i) ? 'me' : ''}"></i>`).join('');

export const PREVIEWS = {
  movie: `<div class="pv pv-movie">
    <div class="screen"><div class="planet"></div><div class="ridge"></div><h4>Galactic<br>Frontier</h4><p>Sci-Fi, 2h 15m, tonight 18:30</p></div>
    <div class="hall"><span class="beam"></span><div class="seats">${seats(48, [3, 4, 9, 14, 15, 16, 27, 33, 34, 41], [20, 21])}</div><p>2 seats <b>$25.00</b></p></div>
    <div class="posters"><i class="p1"><b>The Last Harbor</b></i><i class="p2"><b>Laugh Track</b></i><i class="p3"><b>Midnight Signal</b></i><i class="p4"><b>Dragon’s Reach</b></i></div></div>`,

  food: `<div class="pv pv-food"><header>QuickBite <span>Open until 23:00</span></header>
    <section><h4>Burgers</h4><p><b>Classic Cheeseburger</b><i></i>8.99</p><small>Beef patty, cheddar, pickles, house sauce</small><p><b>Double Bacon Burger</b><i></i>11.49</p><small>Two patties, crispy bacon, smoked cheese</small>
    <h4>From the oven</h4><p><b>Margherita Pizza</b><i></i>12.00</p><small>San Marzano tomato, mozzarella, basil</small><p><b>Chocolate Lava Cake</b><i></i>6.50</p></section>
    <aside><b>Your order</b><span>1 Margherita Pizza</span><span>2 Lava Cakes</span><hr><strong>25.00</strong><em>Place order</em></aside></div>`,

  library: `<div class="pv pv-library"><h4>The Reading Room</h4><p>Five new arrivals this week</p>
    <div class="shelf"><i style="--h:88%;--w:44px;--c:#7c2d12"><b>Dune</b></i><i style="--h:74%;--w:34px;--c:#1e3a5f"><b>Sapiens</b></i><i style="--h:96%;--w:52px;--c:#c8963e;--t:#2a1c05"><b>The Hobbit</b></i><i style="--h:80%;--w:30px;--c:#3f4f3a"><b>Clean Code</b></i><i style="--h:90%;--w:46px;--c:#9f3a2d"><b>Atomic Habits</b></i><i style="--h:70%;--w:38px;--c:#e7dcc4;--t:#3b2a14"><b>Design Patterns</b></i><i class="lean" style="--h:82%;--w:32px;--c:#54345c"><b>Fantasy</b></i></div></div>`,

  task: `<div class="pv pv-task"><nav><b>TaskFlow</b><span>My tasks</span><span class="on">Board</span><span>Calendar</span></nav>
    <div class="cols"><section><h4>To do <i>3</i></h4><p>Build REST API<em>12 Dec</em></p><p>Write unit tests<em>14 Dec</em></p><p>Prepare demo<em>20 Dec</em></p></section>
    <section><h4>In progress <i>1</i></h4><p class="hot">Design database schema<em>8 Dec</em><span></span></p></section><section><h4>Done <i>1</i></h4><p class="off">Write SRS document<em>5 Dec</em></p></section></div></div>`,

  hotel: `<div class="pv pv-hotel"><div class="view"><i class="sun"></i><i class="sea"></i><i class="sill"></i></div>
    <div class="room"><h4>Ocean Deluxe</h4><p>Balcony overlooking the sea</p><b>$189 <small>a night</small></b></div>
    <div class="dates"><span>Check-in <b>14 Mar</b></span><span>Check-out <b>17 Mar</b></span><em>Reserve</em></div></div>`,

  hospital: `<div class="pv pv-hospital"><h4>Dr. Asha Rao</h4><p>Cardiology, 14 years’ experience</p><div class="days"><span>Mon<b>11</b></span><span class="on">Tue<b>12</b></span><span>Wed<b>13</b></span><span>Thu<b>14</b></span></div>
    <div class="slots"><i class="x">09:00</i><i>09:30</i><i class="on">10:00</i><i>10:30</i><i class="x">11:00</i><i>11:30</i></div><em>Book 10:00, $40</em></div>`,

  event: `<div class="pv pv-event"><div class="ticket"><div><h4>Indie<br>Rock<br>Night</h4><p>Blue Hall<br>10 January 2027</p></div><aside><b>$25</b><span>200 left</span></aside></div><div class="ticket two"><div><h4>City Marathon</h4></div><aside><b>$15</b></aside></div></div>`,

  course: `<div class="pv pv-course"><header><b>Autumn timetable</b><span>15 of 20 credits</span></header>
    <div class="week"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span>
      <i style="grid-area:2/1/4/2" class="a"><b>Data Structures</b>Prof. Rao</i><i style="grid-area:3/2/5/3" class="b"><b>Machine Learning</b>45 seats</i><i style="grid-area:2/3/3/4" class="c"><b>Electronics</b></i>
      <i style="grid-area:2/4/4/5" class="a"><b>Data Structures</b>Lab</i><i style="grid-area:4/3/6/4" class="d"><b>Software Engineering</b>Dr. Menon</i><i style="grid-area:4/5/6/6" class="b"><b>Machine Learning</b>Tutorial</i><i style="grid-area:5/1/6/2" class="c"><b>Analytics</b></i></div></div>`,

  rental: `<div class="pv pv-rental"><p>Electric</p><h4>Volt EV</h4><div class="range"><i></i></div><dl><div><dt>Fuel</dt><dd>Electric</dd></div><div><dt>Available</dt><dd>5</dd></div></dl><b>$45<small>/day</small></b></div>`,

  shop: `<div class="pv pv-shop"><header><b>ShopSphere</b><span>Electronics</span><span>Fashion</span><span>Home</span></header>
    <div class="wares"><figure class="g1"><i class="lamp"></i><figcaption>Desk Lamp <b>$32</b></figcaption></figure><figure class="g2"><i class="mug"></i><figcaption>Mug Set <b>$24</b></figcaption></figure><figure class="g3"><i class="watch"></i><figcaption>Smart Watch <b>$129</b></figcaption></figure></div></div>`,

  blog: `<div class="pv pv-blog"><header>InkWell</header><article><h4>Why multi-agent systems?</h4><p>Specialised agents collaborate the way a good team does: each one knows its job, and nobody has to hold the whole project in mind.</p></article>
    <ol><li>Getting started with FastAPI</li><li>SQLite in production</li><li>Writing good tests</li></ol></div>`,
};
