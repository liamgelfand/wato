import Link from 'next/link'
import { StoreButtons } from '@/components/store-buttons'
import { WaitlistForm } from '@/components/waitlist-form'

export default function Home() {
  return (
    <>
      <section className="hero wrap">
        <p className="eyebrow">Launching at UConn</p>
        <h1>
          Dare your friends.
          <br />
          <span className="mark">Film it.</span> Send the clip.
        </h1>
        <p className="lede">
          Wato is the dare app for friend groups. Get dared, do it on camera in 30 seconds or less, and drop the clip
          in the group chat everyone will be quoting tomorrow.
        </p>
        <div id="join" className="join-card">
          <h2>Get early access at UConn</h2>
          <WaitlistForm />
          <StoreButtons />
        </div>
      </section>

      <section className="wrap steps" aria-labelledby="how">
        <h2 id="how">How it works</h2>
        <ol>
          <li>
            <span aria-hidden="true">1</span>
            <div>
              <h3>Get dared</h3>
              <p>A friend sends a dare to you or your whole group. You get a push and a window to do it.</p>
            </div>
          </li>
          <li>
            <span aria-hidden="true">2</span>
            <div>
              <h3>Film it live</h3>
              <p>In-app camera only, 10 to 30 seconds. No gallery uploads, so every clip is real and in the moment.</p>
            </div>
          </li>
          <li>
            <span aria-hidden="true">3</span>
            <div>
              <h3>Send the clip</h3>
              <p>It lands in your group. Friends react live, and the best clips of the week get a spotlight.</p>
            </div>
          </li>
        </ol>
      </section>

      <section className="wrap split">
        <div>
          <h2>Built for groups, not strangers</h2>
          <p>
            Your dorm, your club, your floor. Dares stay inside your groups. Declining a dare is private and never
            costs you anything.
          </p>
        </div>
        <div>
          <h2>Dares with limits</h2>
          <p>
            No dangerous, illegal, sexual or hazing dares, and nothing involving people who did not agree to it. Read
            the <Link href="/safety">community guidelines</Link>.
          </p>
        </div>
      </section>
    </>
  )
}
